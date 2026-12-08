import type {Request,Response} from 'express';
import argon2 from 'argon2';
import {randomBytes} from 'node:crypto';
import {TOTP,Secret} from 'otpauth';
import {z} from 'zod';
import {User} from '../models/index.ts';
import {env} from '../config/env.ts';
import {unseal} from '../security/crypto.ts';
import {log,isAllowedOrigin} from '../middleware/auth.ts';

const schema=z.object({
  email:z.string().email().max(254).transform(s=>s.toLowerCase()),
  password:z.string().min(1).max(256),
  otp:z.string().regex(/^\d{6}$/).optional()
});

const changePasswordSchema=z.object({
  oldPassword:z.string().min(1).max(256),
  newPassword:z.string().min(16).max(256)
});

let dummy:Promise<string>|undefined;

export async function login(req:Request,res:Response){
  if(!isAllowedOrigin(req.get('origin'))){
    res.sendStatus(403);
    return;
  }
  const input=schema.parse(req.body);
  const u=await User.findOne({email:input.email,active:true}).select('+password +mfaSecret');
  dummy??=argon2.hash(randomBytes(32));
  const valid=await argon2.verify(u?.password??await dummy,input.password);
  const fail=async()=>{
    await log('anonymous','login_failed');
    res.status(401).json({error:'Invalid credentials or verification code'});
  };
  if(!u||!valid){
    await fail();
    return;
  }
  if(u.role==='super_admin'||u.mfaSecret){
    if(!u.mfaSecret||!input.otp){
      await fail();
      return;
    }
    const totp=new TOTP({
      secret:Secret.fromBase32(unseal<string>(u.mfaSecret,env.DATA_ENCRYPTION_KEY)),
      digits:6,
      period:30
    });
    const delta=totp.validate({token:input.otp,window:1});
    if(delta===null){
      await fail();
      return;
    }
    const step=Math.floor(Date.now()/30000)+delta;
    const result=await User.updateOne({_id:u._id,lastTotp:{$lt:step}},{$set:{lastTotp:step}});
    if(!result.modifiedCount){
      await fail();
      return;
    }
  }

  await new Promise<void>((resolve,reject)=>req.session.regenerate(e=>e?reject(e):resolve()));
  req.session.userId=u.id;
  req.session.sessionVersion=u.sessionVersion;
  req.session.csrf=randomBytes(32).toString('hex');
  req.session.authenticatedAt=Date.now();
  await new Promise<void>((resolve,reject)=>req.session.save(e=>e?reject(e):resolve()));
  await log(u.id,'login');
  res.json({user:{id:u.id,name:u.name,email:u.email,role:u.role},csrf:req.session.csrf});
}

export function me(req:Request,res:Response){
  res.json({user:req.actor,csrf:req.session.csrf});
}

export async function changePassword(req:Request,res:Response){
  const actor=req.actor;
  if(!actor){
    res.sendStatus(401);
    return;
  }
  const input=changePasswordSchema.parse(req.body);
  const u=await User.findById(actor.id).select('+password');
  if(!u||!u.password){
    res.sendStatus(404);
    return;
  }
  const valid=await argon2.verify(u.password,input.oldPassword);
  if(!valid){
    res.status(400).json({error:'Current password incorrect'});
    return;
  }
  u.password=await argon2.hash(input.newPassword,{type:argon2.argon2id});
  u.sessionVersion=(u.sessionVersion||0)+1;
  await u.save();
  req.session.sessionVersion=u.sessionVersion;
  await new Promise<void>((resolve,reject)=>req.session.save(e=>e?reject(e):resolve()));
  await log(actor.id,'password_changed');
  res.json({success:true});
}

export async function logout(req:Request,res:Response){
  await log(req.actor!.id,'logout');
  await new Promise<void>((resolve,reject)=>req.session.destroy(e=>e?reject(e):resolve()));
  res.clearCookie(env.NODE_ENV==='production'?'__Host-frozex.sid':'frozex.sid',{path:'/'});
  res.sendStatus(204);
}
