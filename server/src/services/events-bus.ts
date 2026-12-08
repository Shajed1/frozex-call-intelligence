import {EventEmitter} from 'node:events';

class AppEventBus extends EventEmitter {}
export const eventBus=new AppEventBus();
eventBus.setMaxListeners(200);

export function broadcast(type:string,data?:unknown){
  eventBus.emit('change',{type,data,timestamp:Date.now()});
}
