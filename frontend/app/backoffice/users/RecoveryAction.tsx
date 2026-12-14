'use client';
import { useState } from 'react';
import { Alert, Button } from '@/app/components/ui';
import { apiRequest } from '@/app/lib/api/client';

export default function RecoveryAction({ userId, email, disabled, invite = false, onSent }: { userId: string; email: string; disabled: boolean; invite?: boolean; onSent?: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function send() {
    if (busy || disabled) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await apiRequest<{ message: string }>('/api/v1/admin/users/' + encodeURIComponent(userId) + (invite ? '/resend-invite' : '/recovery-email'), { method: 'POST', body: {} });
      setMessage(response.message); setConfirming(false); onSent?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível solicitar o envio.');
    } finally { setBusy(false); }
  }
  return <div>
    {message && <p role="status">{message}</p>}
    {error && <Alert variant="error">{error}</Alert>}
    {confirming ? <fieldset disabled={busy || disabled} className="organizations-create__form">
      <legend>{invite ? 'Confirmar reenvio do convite' : 'Confirmar envio de recuperação'}</legend>
      <p>Enviar um link para <strong>{email}</strong>?</p>
      <p>{invite ? 'O usuário poderá confirmar o e-mail e definir sua senha pelo convite mais recente.' : 'A senha atualizada vale para todas as organizações vinculadas à conta.'}</p>
      <Button type="button" onClick={send} disabled={busy || disabled}>{busy ? 'Solicitando...' : 'Confirmar envio'}</Button>
      <Button type="button" variant="secondary" onClick={() => { setConfirming(false); setError(''); }} disabled={busy}>Cancelar</Button>
    </fieldset> : <Button type="button" variant="secondary" disabled={disabled || busy} onClick={() => { setConfirming(true); setMessage(''); setError(''); }}>{invite ? 'Reenviar convite' : 'Enviar recuperação de senha'}</Button>}
  </div>;
}
