const portal = 'https://app.expertenergy.com.br/portal';
const support = 'Para alterar o recebimento destes avisos, fale com seu consultor.';

const notices: Record<string, {title: string; detail: string; action: string; section: string}> = {
  REQUEST: {
    title: 'Há uma solicitação para sua unidade',
    detail: 'Abra a solicitação no Portal do Cliente. Confira o que foi pedido e registre sua validação ou resposta. Se necessário, anexe os documentos no próprio atendimento.',
    action: 'Ver e responder solicitação',
    section: '#notificacoes',
  },
  PORTAL_UPDATE: {
    title: 'Há uma atualização no Portal do Cliente',
    detail: 'Entre no Portal do Cliente para conferir a informação. Se houver uma solicitação aberta, você pode responder no próprio atendimento.',
    action: 'Conferir atualização no Portal',
    section: '#notificacoes',
  },
  AGENDA: {
    title: 'Sua agenda foi atualizada',
    detail: 'Entre no Portal do Cliente para consultar as informações da sua unidade.',
    action: 'Entrar no Portal',
    section: '',
  },
  DEADLINE: {
    title: 'Uma solicitação vence nas próximas 24 horas',
    detail: 'Confira o prazo no Portal do Cliente e registre sua resposta ou envie os documentos solicitados.',
    action: 'Ver solicitação e prazo',
    section: '#notificacoes',
  },
  ACL_PUBLISHED: {
    title: 'O resultado da adesão ACL foi publicado',
    detail: 'Entre no Portal do Cliente para consultar o resultado aprovado da sua unidade.',
    action: 'Consultar resultado da adesão',
    section: '#adesao',
  },
};

export function customerNoticeEmail(event: string) {
  const notice = notices[event];
  if (!notice) throw new Error('Unknown customer notice event');

  const url = portal + notice.section;
  const subject = 'EnergyOS — ' + notice.title;
  const text = [notice.title, notice.detail, notice.action + ': ' + url, support].join('\n\n');
  // Only static, application-owned strings are interpolated. Customer data stays in the Portal.
  const html = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#f1f5f8;color:#243746;font-family:Arial,Helvetica,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden">${notice.title}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f8">
    <tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#fff;border:1px solid #dde6eb;border-radius:12px;overflow:hidden">
        <tr><td bgcolor="#123346" style="padding:24px;border-bottom:4px solid #24b49a">
          <div style="font-size:28px;font-weight:700;color:#fff">Energy<span style="color:#55dcc3">OS</span></div>
          <div style="margin-top:6px;font-size:13px;color:#c5dde5">Portal do Cliente · Expert Energy</div>
        </td></tr>
        <tr><td style="padding:24px">
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.3;color:#123346">${notice.title}</h1>
          <p style="margin:0 0 20px;font-size:16px;line-height:1.6">${notice.detail}</p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 20px"><tr>
            <td bgcolor="#087366" style="border-radius:8px">
              <a href="${url}" style="display:inline-block;padding:14px 20px;color:#fff;font-size:16px;font-weight:700;text-decoration:none">${notice.action}</a>
            </td>
          </tr></table>
          <p style="margin:0;font-size:13px;line-height:1.6;color:#526573">Você precisará entrar com sua conta EnergyOS. Se o botão não abrir, acesse:<br>
            <a href="${url}" style="color:#087366;overflow-wrap:anywhere">${url}</a>
          </p>
        </td></tr>
        <tr><td bgcolor="#f7fafb" style="padding:18px 24px;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.6;color:#526573">
          ${support}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { subject, text, html };
}
