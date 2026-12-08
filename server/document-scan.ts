import {connect} from 'node:net';
import {BadRequestException,ServiceUnavailableException} from '@nestjs/common';
import {demo} from './db';

// Clamd's INSTREAM endpoint stays on the private deployment network.
export async function scanDocument(bytes:Buffer){
  const host=process.env.CLAMAV_HOST;
  if(!host){
    if(demo){
      if(bytes.includes(Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')))throw new BadRequestException('Document rejected by scanner.');
      return;
    }
    throw new ServiceUnavailableException('Document scanning is unavailable.');
  }
  const reply=await new Promise<string>((resolve,reject)=>{
    const socket=connect(Number(process.env.CLAMAV_PORT||3310),host);
    let result='';
    const fail=()=>{socket.destroy();reject(new ServiceUnavailableException('Document scanner did not complete. Please retry.'));};
    socket.setTimeout(15000,fail);
    socket.on('error',fail);
    socket.on('data',chunk=>{
      result+=chunk.toString();
      if(result.length>2048){fail();return;}
      if(result.endsWith('\0')){resolve(result.slice(0,-1).trim());socket.destroy();}
    });
    socket.on('close',()=>resolve(result.trim().replace(/\0$/,'')));
    socket.on('connect',()=>{
      const length=Buffer.alloc(4);length.writeUInt32BE(bytes.length);
      socket.write(Buffer.concat([Buffer.from('zINSTREAM\0'),length,bytes,Buffer.alloc(4)]));
    });
  });
  if(reply.endsWith(' FOUND'))throw new BadRequestException('Document rejected by scanner.');
  if(reply!=='stream: OK')throw new ServiceUnavailableException('Document scanner did not provide clearance.');
}
