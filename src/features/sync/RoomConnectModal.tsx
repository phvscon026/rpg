import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Heart, Shield, UserMinus, Users, Wifi, WifiOff } from 'lucide-react';
import { Badge, Button, Modal } from '../../components/ui';
import type { RoomPlayerEntry } from '../../lib/socket';
import type { RemovePlayerTarget } from '../dm/RemovePlayerModal';

interface NetworkAddress {
  interfaceName: string;
  address: string;
  isPrivate: boolean;
}

interface RoomConnectModalProps {
  open: boolean;
  onClose: () => void;
  roomCode: string | null;
  connected: boolean;
  players: RoomPlayerEntry[];
  onPullToCombat: () => void;
  onRequestRemovePlayer?: (target: RemovePlayerTarget) => void;
}

export function RoomConnectModal({
  open,
  onClose,
  roomCode,
  connected,
  players,
  onPullToCombat,
  onRequestRemovePlayer,
}: RoomConnectModalProps) {
  const [addresses, setAddresses] = useState<NetworkAddress[]>([]);
  const [selectedIp, setSelectedIp] = useState<string>(window.location.hostname);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    fetch('/api/network-info')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const list: NetworkAddress[] = data.addresses ?? [];
        setAddresses(list);
        if (data.primaryIp && data.primaryIp !== 'localhost') {
          setSelectedIp(data.primaryIp);
        }
      })
      .catch(() => {});
  }, [open]);

  const port = window.location.port ? `:${window.location.port}` : '';
  const joinUrl = roomCode
    ? `${window.location.protocol}//${selectedIp}${port}/jogador?sala=${encodeURIComponent(roomCode)}`
    : '';

  async function copyUrl() {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {}
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Mesa Presencial (Wi-Fi Local)"
      subtitle="Os jogadores no mesmo Wi-Fi escaneiam o QR Code pelo celular para sincronizar PV, avatar e condições."
      size="md"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-md bg-inset border border-subtle">
          <div className="flex items-center gap-2">
            {connected ? (
              <Badge variant="success">
                <Wifi className="w-3 h-3" /> Servidor Ativo
              </Badge>
            ) : (
              <Badge variant="danger">
                <WifiOff className="w-3 h-3" /> Offline
              </Badge>
            )}
            {roomCode && (
              <span className="text-sm font-mono font-bold tracking-widest text-brass">
                {roomCode}
              </span>
            )}
          </div>

          {addresses.length > 1 && (
            <select
              value={selectedIp}
              onChange={(e) => setSelectedIp(e.target.value)}
              aria-label="Selecionar IP da rede local"
              className="h-8 rounded-md bg-surface border border-strong px-2 text-xs text-ink font-mono"
            >
              {addresses.map((a) => (
                <option key={`${a.interfaceName}-${a.address}`} value={a.address}>
                  {a.address} ({a.interfaceName})
                </option>
              ))}
            </select>
          )}
        </div>

        {roomCode ? (
          <div className="flex flex-col items-center gap-3 p-5 rounded-md bg-inset border border-subtle">
            <div className="p-3 rounded-md bg-[#F1ECE1]">
              <QRCodeSVG value={joinUrl} size={184} level="M" bgColor="#F1ECE1" fgColor="#11100E" />
            </div>
            <div className="w-full flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={joinUrl}
                className="flex-1 h-9 rounded-md bg-surface border border-strong px-2.5 text-xs font-mono text-ink-secondary"
              />
              <Button
                variant="secondary"
                size="sm"
                icon={copied ? <Check className="w-3.5 h-3.5 text-[#82C9A0]" /> : <Copy className="w-3.5 h-3.5" />}
                onClick={copyUrl}
              >
                {copied ? 'Copiado' : 'Copiar'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="p-5 rounded-md bg-inset border border-subtle text-center text-xs text-ink-secondary">
            Inicie a aplicação com <code className="text-brass font-mono">npm run dev</code> para
            subir o servidor WebSocket local e gerar o QR Code.
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#8FB7D4]" />
              Jogadores Conectados ({players.length})
            </span>
            {players.length > 0 && (
              <Button variant="primary" size="sm" onClick={onPullToCombat}>
                Puxar p/ Iniciativa
              </Button>
            )}
          </div>

          {players.length === 0 ? (
            <p className="text-xs text-ink-muted p-3 rounded-md bg-inset border border-dashed border-strong text-center">
              Nenhum celular conectado ainda. Peça aos jogadores para escanear o QR Code acima.
            </p>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {players.map((entry) => {
                const ch = entry.character;
                if (!ch) return null;
                return (
                  <div
                    key={entry.socketId}
                    className="p-3 rounded-md bg-inset border border-subtle flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-8 h-8 rounded-md overflow-hidden shrink-0 flex items-center justify-center text-xs font-bold text-canvas border-2"
                        style={{
                          backgroundColor: ch.avatarDataUrl ? '#141210' : ch.avatarColor,
                          borderColor: ch.avatarColor,
                        }}
                      >
                        {ch.avatarDataUrl ? (
                          <img
                            src={ch.avatarDataUrl}
                            alt={ch.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          ch.name.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-ink truncate">{ch.name}</div>
                        <div className="text-[11px] text-ink-secondary truncate">
                          {ch.race} • {ch.className} Nv. {ch.level}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-xs shrink-0 tabular-stat">
                      <span className="inline-flex items-center gap-1 text-brass font-bold">
                        <Shield className="w-3.5 h-3.5" /> {ch.armorClass}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#E88A87] font-bold">
                        <Heart className="w-3.5 h-3.5" /> {ch.hpCurrent}/{ch.hpMax}
                      </span>
                      {onRequestRemovePlayer && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestRemovePlayer({
                              id: ch.id,
                              name: ch.name,
                              race: ch.race,
                              className: ch.className,
                              level: ch.level,
                              hasAvatar: Boolean(ch.avatarDataUrl),
                              isOnline: true,
                            })
                          }
                          title={`Remover ${ch.name} da campanha`}
                          aria-label={`Remover ${ch.name} da campanha`}
                          className="w-7 h-7 rounded-md border border-subtle bg-surface text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft hover:border-crimson flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
