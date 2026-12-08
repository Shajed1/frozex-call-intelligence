import React,{useState} from 'react';
import {NavLink} from 'react-router-dom';
import {Headset,ShieldCheck} from 'lucide-react';
import {ErrorBox} from '../components/Common';
import {api,setCsrf} from '../api';

export default function LoginPage({onLogin}:{onLogin:()=>void}){
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);

  return (
    <main className="login">
      <aside>
        <div className="brand large">
          <div className="brandmark"><Headset/></div>
          <div>FROZEX<small>CALL INTELLIGENCE</small></div>
        </div>
        <h1>Every conversation.<br/>A clearer opportunity.</h1>
        <p>Private workspace for inbound call insights, customer relationships and sales operations.</p>
        <div className="loginfeature"><ShieldCheck/> Restricted access · Secure sessions</div>
      </aside>

      <section>
        <form onSubmit={async e=>{
          e.preventDefault();
          setBusy(true);
          setError('');
          const f=new FormData(e.currentTarget);
          try{
            const r=await api('/auth/login','POST',{
              email:f.get('email'),
              password:f.get('password'),
              ...(f.get('otp')?{otp:f.get('otp')}:{})
            });
            setCsrf(r.csrf);
            onLogin();
          }catch(e){
            setError((e as Error).message);
          }finally{
            setBusy(false);
          }
        }}>
          <h2>Sign in</h2>
          <p>Enter your authorized workspace credentials.</p>
          <label>
            Email
            <input autoComplete="username" name="email" type="email" required/>
          </label>
          <label>
            Password
            <input autoComplete="current-password" name="password" type="password" required/>
          </label>
          <label>
            Authenticator code (if required)
            <input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}/>
          </label>
          {error&&<ErrorBox error={{message:error}}/>}
          <button className="primary" disabled={busy}>{busy?'Signing in…':'Sign in'}</button>
          <small>Account access or recovery: contact your administrator.</small>
          <div className="legal-links">
            <NavLink to="/privacy">Privacy</NavLink>
            <NavLink to="/terms">Terms</NavLink>
          </div>
        </form>
      </section>
    </main>
  );
}
