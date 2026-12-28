import { DEFAULT_OPTIONS } from '../src/constants';
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { NetworkManager } from '../src/net/NetworkManager';
import type { NetHandlers,NetSettings,PlayerProfile } from '../src/types';

class Channel extends EventEmitter {
  open=false;
  dataChannel={bufferedAmount:0};
  other!:Channel;
  constructor(readonly peer:string,readonly label:string) { super(); }
  send(data:unknown) { this.other.emit('data',data); }
  close() {
    if (!this.open) return;
    this.open=false;
    this.emit('close');
    this.other.close();
  }
}
const peers=new Map<string,LocalPeer>();
class LocalPeer extends EventEmitter {
  id:string;
  constructor(id:unknown) {
    super();
    this.id=typeof id==='string'?id:'guest'+peers.size;
    peers.set(this.id,this);
    queueMicrotask(()=>this.emit('open',this.id));
  }
  connect(address:string,options:{label:string}) {
    const incoming=new Channel(this.id,options.label);
    const outgoing=new Channel(address,options.label);
    outgoing.other=incoming;
    incoming.other=outgoing;
    peers.get(address)!.emit('connection',incoming);
    queueMicrotask(()=>{
      incoming.open=outgoing.open=true;
      incoming.emit('open');
      outgoing.emit('open');
    });
    return outgoing;
  }
  destroy() { peers.delete(this.id); }
}
vi.mock('peerjs',()=>({get Peer(){return LocalPeer;}}));
const profile:PlayerProfile={id:'p1',name:'Игрок',color:'#012345',hatId:'none',pattern:'dots',bot:null};
const settings:NetSettings={turnUrl:'',turnUser:'',turnPassword:'',peerHost:'',peerPort:443,peerPath:'/',peerSecure:true};
function handlers():NetHandlers {
  return {
    onAction:vi.fn(),onGuestJoined:vi.fn(),onGuestLeft:vi.fn(),onHostPacket:vi.fn(),onSnapshot:vi.fn(),onError:vi.fn(),
  };
}
const config={mode:'online',targetScore:300,courseId:'bastion',seed:123,hopEnabled:true,...DEFAULT_OPTIONS} as const;
afterEach(()=>{
  vi.unstubAllGlobals();
  peers.clear();
});

it('admits guests, upserts profiles, starts a match, rejects newcomers and tears down both links',async()=>{
  vi.stubGlobal('RTCPeerConnection',class {});
  const host=new NetworkManager(), guest=new NetworkManager(), late=new NetworkManager();
  const h=handlers(),g=handlers();
  try {
    host.setLobby(config,[profile],false);
    const code=await host.createRoom(profile,settings,h);
    await guest.joinRoom(code,profile,settings,g);
    expect(guest.localPlayerId).toBe('g2');
    expect(g.onHostPacket).toHaveBeenCalledWith(expect.objectContaining({type:'welcome',config}));
    expect(h.onGuestJoined).toHaveBeenCalledOnce();
    guest.updateProfile({...profile,name:'Миша'});
    expect(h.onGuestJoined).toHaveBeenLastCalledWith({...profile,name:'Миша',id:'g2'});
    host.setLobby(config,[profile,{...profile,id:'g2'}],true);
    guest.sendAction({type:'hop',playerId:'p1'});
    guest.sendAction({type:'hop',playerId:'g2'});
    expect(h.onAction).toHaveBeenCalledOnce();
    guest.sendAction({type:'place',playerId:'g2',cell:{cx:1,cz:2},trapId:'fan',rot:0});
    expect(g.onHostPacket).toHaveBeenLastCalledWith({type:'PLACE_REJECTED',reason:'bad_target'});
    const place={type:'place',playerId:'g2',cell:{cx:1,cz:2},trapId:'fan',rot:0,y:1.6} as const;
    guest.sendAction(place);
    expect(h.onAction).toHaveBeenLastCalledWith(place);
    host.rejectPlacement('g2','occupied');
    expect(g.onHostPacket).toHaveBeenLastCalledWith({type:'PLACE_REJECTED',reason:'occupied'});
    host.sendSnapshot({type:'snapshot',seq:5,roundTime:1,pucks:[],balls:[]});
    expect(g.onSnapshot).toHaveBeenCalledOnce();
    expect(guest.sampleRemote(performance.now())?.seq).toBe(5);
    await expect(late.joinRoom(code,profile,settings,handlers())).rejects.toThrow('Матч уже идёт');
    guest.leave();
    expect(h.onGuestLeft).toHaveBeenCalledExactlyOnceWith('g2');
    expect(guest.sampleRemote(performance.now())).toBeNull();
    expect(guest.role).toBe('offline');
  } finally { late.leave(); guest.leave(); host.leave(); }
});
