import { UpdateMembershipStatusDto } from '../dto/update-membership-status.dto';
import { UpdateUserDetailsDto } from '../dto/update-user-details.dto';
import {
  Body,
  ForbiddenException,
  ServiceUnavailableException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Header,
  HttpCode,
  Delete,
  Patch,
  Post,
  Req,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { Request } from 'express';
import { RequirePermission } from '../../../../common/decorators/require-permission.decorator';
import { Tenant } from '../../../../common/decorators/tenant.decorator';
import { PERMISSIONS } from '../../../../common/constants/permissions';
import { TenantContext } from '../../../../common/interfaces/tenant-context.interface';
import { InviteUserDto } from '../dto/invite-user.dto';
import { UpdateUserAffiliationDto } from '../dto/update-user-affiliation.dto';
import { UpdateUserRoleDto } from '../dto/update-user-role.dto';
import { UsersService } from '../services/users.service';
import {assertUserAdministrator} from '../services/user-administration';
import {UserRequestsService} from '../services/user-requests.service';

@Controller('admin/users')
export class UsersController {
  constructor(private usersService: UsersService,private requests?:UserRequestsService) {}

  @Post('invite')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_INVITE])
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  )
  async invite(
    @Body() dto: InviteUserDto,
    @Tenant() tenant: TenantContext,
    @Req() request: Request,
  ) {
    assertUserAdministrator(tenant);
    if(!this.requests)throw new ServiceUnavailableException('Fluxo de aprovação indisponível.');
    return this.requests.submitInvite(dto,tenant);
  }

  @Post(':userId/resend-invite')
  @HttpCode(200)
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_INVITE])
  async resendInvite(@Param('userId', new ParseUUIDPipe()) userId: string, @Tenant() tenant: TenantContext) {
    assertUserAdministrator(tenant);
    return this.usersService.resendInvite(userId, tenant);
  }

  @Get('authentication-status')
  @Header('Cache-Control', 'no-store')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_VIEW])
  async authenticationStatus(@Tenant() tenant: TenantContext) {
    return this.usersService.authenticationStatus(tenant.organizationId);
  }

  @Post(':userId/notification')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_INVITE])
  async notification(@Param('userId') userId:string,@Tenant() tenant:TenantContext) {
    assertUserAdministrator(tenant);
    return this.usersService.notifyExistingMember(userId,{organizationId:tenant.organizationId,actorPermissions:tenant.permissions,platformOperation:tenant.accessMode==='platform_operation'});
  }

  @Get()
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_VIEW])
  async findAll(@Tenant() tenant: TenantContext) {
    return this.usersService.findAll(tenant.organizationId);
  }

  @Get('roles')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_VIEW])
  async roles(@Tenant() tenant:TenantContext) { return this.usersService.availableRoles(tenant.organizationId,tenant.accessMode==='platform_operation',tenant.permissions); }

  @Patch(':userId/details')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_UPDATE])
  @UsePipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}))
  async details(@Param('userId') userId:string,@Body() dto:UpdateUserDetailsDto,@Tenant() tenant:TenantContext,@Req() req:Request) {
    assertUserAdministrator(tenant);
    if(tenant.role!=='admin_org'&&tenant.accessMode!=='platform_operation'){
      const current=await this.usersService.findOne(userId,tenant.organizationId);
      if(current.affiliationType!==dto.affiliationType)throw new ForbiddenException('A alteração entre vínculo interno e externo exige administrador.');
    }
    return this.usersService.updateDetails(userId,dto,{actorUserId:tenant.userId,organizationId:tenant.organizationId,ipAddress:req.ip,userAgent:req.get('user-agent')});
  }

  @Get(':userId')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_VIEW])
  async findOne(
    @Param('userId') userId: string,
    @Tenant() tenant: TenantContext,
  ) {
    return this.usersService.findOne(userId, tenant.organizationId);
  }

  @Patch(':userId/status')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_UPDATE, PERMISSIONS.ORGANIZATION_USERS_DELETE])
  @UsePipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}))
  async status(@Param('userId') userId: string, @Body() dto: UpdateMembershipStatusDto, @Tenant() tenant: TenantContext, @Req() request: Request) {
    assertUserAdministrator(tenant);
    return this.usersService.setMembershipStatus(userId, dto.status, {
      actorUserId: tenant.userId, organizationId: tenant.organizationId,
      actorPermissions: tenant.permissions, platformOperation: tenant.accessMode === 'platform_operation',
      ipAddress: request.ip, userAgent: request.get('user-agent'),
    });
  }

  @Delete(':userId')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_DELETE])
  async deactivate(
    @Param('userId') userId: string,
    @Tenant() tenant: TenantContext,
    @Req() request: Request,
  ) {
    assertUserAdministrator(tenant);
    return this.usersService.deactivate(userId, {
      actorUserId: tenant.userId,
      actorPermissions: tenant.permissions,
      platformOperation: tenant.accessMode === 'platform_operation',
      organizationId: tenant.organizationId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    });
  }

  @UsePipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}))
  @Patch(':userId/role')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_UPDATE])
  async updateRole(
    @Param('userId') userId: string,
    @Body() dto: UpdateUserRoleDto,
    @Tenant() tenant: TenantContext,
    @Req() request: Request,
  ) {
    assertUserAdministrator(tenant);
    if(tenant.role!=='admin_org'&&tenant.accessMode!=='platform_operation')throw new ForbiddenException('Encaminhe a alteração de permissões ao administrador pela área Autorizações.');
    await this.usersService.assertAssignable(dto.roleId,tenant.organizationId,tenant.permissions,tenant.accessMode==='platform_operation');
    return this.usersService.updateRole(
      userId,
      dto.roleId,
      {
        actorUserId: tenant.userId,
        organizationId: tenant.organizationId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
        ...(tenant.accessMode==='platform_operation'?{platformOperation:true}:{}),
      },
    );
  }

  @UsePipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}))
  @Patch(':userId/affiliation')
  @RequirePermission([PERMISSIONS.ORGANIZATION_USERS_UPDATE])
  async updateAffiliation(
    @Param('userId') userId: string,
    @Body() dto: UpdateUserAffiliationDto,
    @Tenant() tenant: TenantContext,
    @Req() request: Request,
  ) {
    assertUserAdministrator(tenant);
    if(tenant.role!=='admin_org'&&tenant.accessMode!=='platform_operation')throw new ForbiddenException('A alteração entre vínculo interno e externo exige administrador.');
    return this.usersService.updateAffiliation(userId, dto.affiliationType, {
      actorUserId: tenant.userId,
      organizationId: tenant.organizationId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    });
  }
}
