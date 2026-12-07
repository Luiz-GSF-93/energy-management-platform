'use client';
import CoreSubscriptionBoundary from './CoreSubscriptionBoundary';

import {
  ReactNode,
  useEffect,
} from 'react';
import { useRouter } from 'next/navigation';

import {
  Button,
  ErrorState,
  LoadingState,
} from '@/app/components/ui';
import { useAuth } from '@/app/providers';
import { rememberPortalEntry } from '@/app/lib/auth/portal-entry';

interface ProtectedRouteProps {
  children: ReactNode;
}

export default function ProtectedRoute({
  children,
}: ProtectedRouteProps) {
  const router = useRouter();

  const {
    status,
    refresh,
  } = useAuth();

  useEffect(() => {
    if (status === 'mfa_required') {
      rememberPortalEntry();
      router.replace('/auth/mfa');
    }
    if (status === 'unauthenticated') {
      rememberPortalEntry();
      router.replace('/auth/login');
    }
  }, [router, status]);

  if (status === 'error') {
    return (
      <div>
        <ErrorState
          title="Não foi possível validar a sessão"
          description={
            'O serviço de autenticação não respondeu ' +
            'corretamente. Sua sessão não foi descartada.'
          }
        />

        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <a href="/auth/login">Entrar novamente</a>
          <a href="/status">Verificar disponibilidade dos serviços</a>
          <Button
            variant="secondary"
            onClick={() => {
              void refresh();
            }}
          >
            Tentar novamente
          </Button>
        </div>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return (
      <LoadingState
        title={
          status === 'loading'
            ? 'Validando acesso...'
            : 'Redirecionando...'
        }
        description={
          status === 'loading'
            ? 'Validando identidade, organização e permissões.'
            : 'Sessão não autenticada.'
        }
      />
    );
  }

  return <CoreSubscriptionBoundary>{children}</CoreSubscriptionBoundary>;
}
