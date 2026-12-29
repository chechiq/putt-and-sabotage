import { Peer, type DataConnection, type PeerOptions } from 'peerjs';
import { DEFAULT_OPTIONS, NET, RULES } from '../constants';
import type {
  GuestPacket, HostPacket, INetworkManager, MatchConfig, NetError, NetHandlers, NetPacket, NetSettings,
  PlaceError, PlayerAction, PlayerProfile, Snapshot,
} from '../types';
import { cleanProfile, SnapshotBuffer, validAction, validCursor, type PartyCursor } from './Protocol';

const CONTROL = 'putt-control';
const STREAM = 'putt-stream';
const CURSOR_INTERVAL = 1000 / 15;
const messages: Record<NetError,string> = {
  timeout:'Не удалось подключиться за 12 секунд. Проверьте сеть. При строгом NAT укажите TURN в настройках.',
  not_found:'Комната не найдена. Проверьте код приглашения.',
  full:'В комнате уже четыре игрока.',
  in_match:'Матч уже идёт. Дождитесь следующей игры.',
  signalling:'Сервер связи недоступен. Проверьте подключение и сетевые настройки.',
  unsupported:'В этом браузере нет поддержки WebRTC.',
  host_left:'Связь с ведущим прервалась.',
};
interface Link {
  nextCursor?: number;
  control?: DataConnection;
  stream?: DataConnection;
  id?: string;
  profile?: PlayerProfile;
  expiry?: ReturnType<typeof setTimeout>;
}
function randomCode(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(NET.codeLength)),
    n=>NET.codeAlphabet[n%NET.codeAlphabet.length]).join('');
}
function options(settings: NetSettings): PeerOptions {
  const iceServers: RTCIceServer[] = NET.stunUrls.map(urls=>({urls}));
  if (settings.turnUrl) iceServers.push({
    urls:settings.turnUrl,username:settings.turnUser,credential:settings.turnPassword,
  });
  const result: PeerOptions = {config:{iceServers}};
  if (settings.peerHost) Object.assign(result,{
    host:settings.peerHost,port:settings.peerPort,path:settings.peerPath || '/',secure:settings.peerSecure,
  });
  return result;
}
function send(channel: DataConnection|undefined, packet: NetPacket | PartyCursor): void {
  if (!channel?.open) return;
  try {
    channel.send(packet)?.catch(()=>channel.close());
  } catch { channel.close(); }
}

export class NetworkManager implements INetworkManager {
  onCursor?: (cursor: PartyCursor) => void;
  private nextCursor = 0;
  private pendingCursor?: PartyCursor;
  private cursorTimer?: ReturnType<typeof setTimeout>;
  role: INetworkManager['role'] = 'offline';
  localPlayerId: string|null = null;
  roomCode: string|null = null;
  private peer?: Peer;
  private handlers?: NetHandlers;
  private readonly links = new Map<string,Link>();
  private host?: Link;
  private readonly buffer = new SnapshotBuffer();
  private nextSnapshot = 0;
  private nextGhost = 0;
  private config: MatchConfig = {
    mode:'online',courseId:'meadow',targetScore:RULES.defaultTargetScore,
    hopEnabled:true,...DEFAULT_OPTIONS,seed:0,
  };
  private players: PlayerProfile[] = [];
  private playing = false;
  private waiting?: { resolve:()=>void; reject:(reason:Error)=>void };
  private timeout?: ReturnType<typeof setTimeout>;
  private reconnect?: ReturnType<typeof setTimeout>;

  setLobby(config: MatchConfig, players: PlayerProfile[], inMatch: boolean): void {
    this.config = {...config};
    this.players = [...players];
    this.playing = inMatch;
    if (!inMatch) this.broadcast({type:'lobby',config,players});
  }
  updateProfile(profile: PlayerProfile): void {
    send(this.host?.control,{type:'profile',profile});
  }

  async createRoom(profile: PlayerProfile, settings: NetSettings, handlers: NetHandlers): Promise<string> {
    if (this.role!=='offline') this.leave();
    this.role='host';
    this.localPlayerId='p1';
    if (!this.players.length) this.players=[{...profile,id:'p1',bot:null}];
    await this.connect(settings,profile,handlers);
    return this.roomCode!;
  }

  async joinRoom(code: string,profile: PlayerProfile,settings: NetSettings,handlers: NetHandlers): Promise<void> {
    if (this.role!=='offline') this.leave();
    this.roomCode=code.trim().toUpperCase();
    this.role='guest';
    if (this.roomCode.length!==NET.codeLength || [...this.roomCode].some(c=>!NET.codeAlphabet.includes(c))) {
      this.leave();
      handlers.onError('not_found',messages.not_found);
      throw new Error(messages.not_found);
    }
    await this.connect(settings,profile,handlers);
  }

  private connect(settings: NetSettings,profile: PlayerProfile,handlers: NetHandlers): Promise<void> {
    this.handlers=handlers;
    return new Promise((resolve,reject)=>{
      this.waiting={resolve,reject};
      this.timeout=setTimeout(()=>this.fail('timeout'),NET.connectTimeout*1000);
      if (typeof RTCPeerConnection==='undefined') return this.fail('unsupported');
      const host=this.role==='host';
      const open=(attempt:number):void=>{
        let peer: Peer;
        try {
          if (host) this.roomCode=randomCode();
          peer=this.peer=host ? new Peer(NET.peerPrefix+this.roomCode,options(settings)) : new Peer(options(settings));
        } catch { this.fail('signalling'); return; }
        peer.on('open',()=>{
          if (this.peer!==peer || !this.waiting) return;
          if (host) this.ready();
          else if (!this.host) {
            try { this.connectGuest(peer,profile); }
            catch { this.fail('signalling'); }
          }
        });
        peer.on('connection',conn=>{
          if (this.peer!==peer || !host) conn.close();
          else this.accept(conn);
        });
        peer.on('disconnected',()=>{
          if (this.peer!==peer || peer.destroyed) return;
          clearTimeout(this.reconnect);
          this.reconnect=setTimeout(()=>{
            if (this.peer!==peer || !peer.disconnected || peer.destroyed) return;
            try { peer.reconnect(); } catch { this.fail('signalling'); }
          },1500);
        });
        peer.on('error',error=>{
          if (this.peer!==peer) return;
          if (error.type==='unavailable-id' && host && this.waiting && attempt<8) {
            this.peer=undefined;
            peer.destroy();
            open(attempt+1);
          } else if (error.type==='peer-unavailable') {
            if (!host && this.waiting) this.fail('not_found');
          } else if (error.type==='browser-incompatible') this.fail('unsupported');
          else if (!this.waiting && ['network','socket-error','socket-closed','webrtc'].includes(error.type)) {
            // Existing data channels can keep the match running while signalling reconnects.
          } else this.fail('signalling');
        });
        peer.on('close',()=>{ if (this.peer===peer) this.fail('signalling'); });
      };
      open(0);
    });
  }

  private ready(): void {
    clearTimeout(this.timeout);
    this.waiting?.resolve();
    this.waiting=undefined;
  }
  private fail(error: NetError): void {
    const handlers = this.handlers;
    this.waiting?.reject(new Error(messages[error]));
    this.waiting=undefined;
    this.leave();
    handlers?.onError(error,messages[error]);
  }

  private connectGuest(peer: Peer,profile: PlayerProfile): void {
    const address=NET.peerPrefix+this.roomCode;
    const control=peer.connect(address,{label:CONTROL,reliable:true,serialization:'binary'});
    const stream=peer.connect(address,{label:STREAM,reliable:false,serialization:'json'});
    const link=this.host={control,stream};
    const lost=()=>{ if (this.host===link) this.fail(this.waiting?'timeout':'host_left'); };
    const hello=()=>{
      if (this.host===link && control.open && stream.open) send(control,{type:'hello',profile});
    };
    for (const c of [control,stream]) {
      c.on('open',hello);
      c.on('error',lost);
      c.on('close',lost);
    }
    stream.on('data',data=>{
      if (this.host!==link || this.waiting) return;
      if (validCursor(data)) {
        this.onCursor?.(data);
        return;
      }
      const frame=data as Snapshot;
      if (this.buffer.push(frame,performance.now())) this.handlers?.onSnapshot(frame);
    });
    control.on('data',data=>{
      if (this.host!==link || !data) return;
      const packet=data as HostPacket;
      if (packet.type==='bye') return this.fail('host_left');
      if (packet.type==='rejected') return this.fail(packet.reason==='full'?'full':'in_match');
      if (packet.type==='welcome' && this.waiting) {
        this.localPlayerId=packet.playerId;
        this.ready();
      }
      if (!this.waiting) this.handlers?.onHostPacket(packet);
    });
  }

  private accept(conn: DataConnection): void {
    const key=conn.peer;
    const channel=conn.label===CONTROL?'control':conn.label===STREAM?'stream':null;
    if (!channel) { conn.close(); return; }
    const link: Link=this.links.get(key)??{};
    if (link[channel]) { conn.close(); return; }
    link[channel]=conn;
    if (!this.links.has(key)) {
      link.expiry=setTimeout(()=>this.drop(key,link),NET.connectTimeout*1000);
      this.links.set(key,link);
    }
    conn.on('error',()=>this.drop(key,link));
    conn.on('close',()=>this.drop(key,link));
    conn.on('open',()=>this.admit(link));
    if (channel==='stream') {
      conn.on('data', data => {
        if (!this.playing || !link.id || this.links.get(key)!==link || !validCursor(data, link.id)) return;
        const now = performance.now();
        // Allow one packet of jitter, but cap the relay rate per connection.
        if (now < (link.nextCursor ?? 0) - CURSOR_INTERVAL) return;
        link.nextCursor = Math.max(now, link.nextCursor ?? 0) + CURSOR_INTERVAL;
        const { playerId, round, nx, ny } = data;
        const cursor: PartyCursor = { type: 'cursor', playerId, round, nx, ny };
        this.onCursor?.(cursor);
        this.relayCursor(cursor);
      });
      return;
    }
    conn.on('data',data=>{
      if (this.links.get(key)!==link || !data) return;
      const packet=data as GuestPacket;
      if (!link.id) {
        if (packet.type==='hello') {
          link.profile=packet.profile;
          this.admit(link);
        }
        return;
      }
      if (!this.playing && packet.type==='profile') {
        const profile=cleanProfile(packet.profile,link.id);
        if (profile) this.handlers?.onGuestJoined(profile);
      }
      if (packet.type==='action') {
        const action = packet.action;
        if (this.playing && validAction(packet.action,link.id)) this.handlers?.onAction(packet.action);
        else if (action?.type === 'place' || action?.type === 'detonate')
          this.rejectPlacement(link.id, this.playing ? 'bad_target' : 'wrong_phase');
      }
    });
  }

  private admit(link: Link): void {
    if (link.id || !link.control?.open || !link.stream?.open || !link.profile) return;
    const occupied=new Set([...this.links.values()].map(l=>l.id));
    const id=Array.from({length:RULES.maxPlayers-1},(_,i)=>'g'+(i+2)).find(k=>!occupied.has(k));
    if (this.playing || !id || this.players.filter(p=>!p.bot).length>=RULES.maxPlayers) {
      send(link.control,{type:'rejected',reason:this.playing?'in_match':'full'});
      return;
    }
    const profile=cleanProfile(link.profile,id);
    if (!profile) { link.control.close(); return; }
    clearTimeout(link.expiry);
    link.id=id;
    this.players=[...this.players.filter(p=>!p.bot),profile];
    send(link.control,{type:'welcome',config:this.config,players:this.players,playerId:id});
    this.handlers?.onGuestJoined(profile);
  }

  private drop(key: string,link: Link): void {
    if (this.links.get(key)!==link) return;
    this.links.delete(key);
    clearTimeout(link.expiry);
    link.control?.close();
    link.stream?.close();
    if (link.id) {
      this.players=this.players.filter(p=>p.id!==link.id);
      this.handlers?.onGuestLeft(link.id);
    }
  }

  rejectPlacement(id: string, reason: PlaceError): void {
    for (const link of this.links.values()) if (link.id === id) send(link.control, {type:'PLACE_REJECTED',reason});
  }
  broadcast(packet: HostPacket): void {
    for (const link of this.links.values()) if (link.id) send(link.control,packet);
  }
  private relayCursor(cursor: PartyCursor): void {
    for (const link of this.links.values()) {
      if (link.id && link.id !== cursor.playerId && link.stream?.open && link.stream.dataChannel.bufferedAmount < 32768)
        send(link.stream, cursor);
    }
  }
  // Keep the last movement, including when a pointer stops between ticks.
  sendCursor(cursor: PartyCursor): void {
    if (this.role === 'offline' || cursor.playerId !== this.localPlayerId) return;
    this.pendingCursor = cursor;
    if (this.cursorTimer !== undefined) return;
    const flush = () => {
      this.cursorTimer = undefined;
      const current = this.pendingCursor;
      if (!current) return;
      this.pendingCursor = undefined;
      this.nextCursor = performance.now() + CURSOR_INTERVAL;
      if (this.role === 'host') this.relayCursor(current);
      else if (this.host?.stream?.open && this.host.stream.dataChannel.bufferedAmount < 32768)
        send(this.host.stream, current);
    };
    const wait = this.nextCursor - performance.now();
    if (wait > 0) this.cursorTimer = setTimeout(flush, Math.ceil(wait));
    else flush();
  }
  sendSnapshot(snapshot: Snapshot): void {
    const now=performance.now(), step=1000/NET.snapshotHz;
    if (now<this.nextSnapshot) return;
    this.nextSnapshot = now-this.nextSnapshot > step ? now+step : this.nextSnapshot+step;
    for (const link of this.links.values()) {
      if (link.id && link.stream?.open && link.stream.dataChannel.bufferedAmount<32768) send(link.stream,snapshot);
    }
  }
  sendAction(action: PlayerAction): void {
    if (action.type==='ghost') {
      const now=performance.now();
      if (now<this.nextGhost) return;
      this.nextGhost=now+1000/NET.ghostHz;
    }
    send(this.host?.control,{type:'action',action});
  }
  sampleRemote(now: number): Snapshot|null { return this.buffer.sample(now); }

  leave(): void {
    clearTimeout(this.cursorTimer);
    this.cursorTimer = this.pendingCursor = undefined;
    this.nextCursor = 0;
    clearTimeout(this.timeout);
    clearTimeout(this.reconnect);
    this.waiting?.reject(new Error('Подключение отменено.'));
    this.waiting=undefined;
    this.handlers=undefined;
    this.broadcast({type:'bye'});
    const peer=this.peer;
    this.peer=undefined;
    // Closing a PeerJS connection removes it from its owning array. Close both
    // channels explicitly before destroy(), which iterates that same array.
    const host=this.host;
    this.host=undefined;
    host?.control?.close();
    host?.stream?.close();
    for (const [key,link] of this.links) this.drop(key,link);
    peer?.destroy();
    this.buffer.clear();
    this.nextGhost=this.nextSnapshot=0;
    this.role='offline';
    this.localPlayerId=this.roomCode=null;
    this.players=[];
    this.playing=false;
    if (typeof window!=='undefined') {
      const url=new URL(window.location.href);
      if (url.searchParams.has('room')) {
        url.searchParams.delete('room');
        history.replaceState(history.state,'',url);
      }
    }
  }
}
