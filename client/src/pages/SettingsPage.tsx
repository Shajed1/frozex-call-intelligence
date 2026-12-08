import React,{useState} from 'react';
import {
  Heading,Panel,ErrorBox,Pending,
  useData,useAction,title,fmt
} from '../components/Common';
import {api} from '../api';

export default function SettingsPage(){
  const q=useData('/settings');
  const a=useAction();
  const [oldPassword,setOldPassword]=useState('');
  const [newPassword,setNewPassword]=useState('');
  const [pwMsg,setPwMsg]=useState('');
  const [pwError,setPwError]=useState('');
  const [retentionMsg,setRetentionMsg]=useState('');

  const handleChangePassword=async(e:React.FormEvent)=>{
    e.preventDefault();
    setPwMsg('');
    setPwError('');
    try{
      await api('/auth/change-password','POST',{oldPassword,newPassword});
      setPwMsg('Password changed successfully.');
      setOldPassword('');
      setNewPassword('');
    }catch(err:any){
      setPwError(err.message||'Failed to change password');
    }
  };

  const handleRetentionCleanup=async()=>{
    setRetentionMsg('');
    try{
      const res=await api('/settings/retention/cleanup','POST');
      setRetentionMsg(`Retention job executed: ${res?.deletedCalls??0} expired calls removed.`);
    }catch(err:any){
      setRetentionMsg('Cleanup error: '+(err.message||'failed'));
    }
  };

  return (
    <>
      <Heading
        title="Settings"
        description="Environment-controlled privacy and workspace configuration."
      />

      <Panel title="Workspace configuration">
        {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
          <div className="kv">
            {Object.entries(q.data??{}).map(([k,v])=>(
              <div key={k}>
                <span>{title(k)}</span>
                <b>{fmt(v)}</b>
              </div>
            ))}
          </div>
        )}
        <p className="muted" style={{marginTop:12}}>
          Configuration is managed by the deployment administrator. The displayed retention value is an active policy setting.
        </p>
        <div style={{marginTop:14}}>
          <button type="button" onClick={handleRetentionCleanup}>
            Run retention cleanup now
          </button>
          {retentionMsg&&<small style={{display:'block',marginTop:6,color:'var(--muted)'}}>{retentionMsg}</small>}
        </div>
      </Panel>

      <Panel title="Account security">
        <form onSubmit={handleChangePassword} style={{maxWidth:420}}>
          <label style={{display:'block',marginBottom:10}}>
            Current password
            <input
              type="password"
              value={oldPassword}
              onChange={e=>setOldPassword(e.target.value)}
              required
              style={{width:'100%',marginTop:4}}
            />
          </label>
          <label style={{display:'block',marginBottom:12}}>
            New password (16+ characters)
            <input
              type="password"
              value={newPassword}
              onChange={e=>setNewPassword(e.target.value)}
              required
              minLength={16}
              style={{width:'100%',marginTop:4}}
            />
          </label>
          {pwError&&<ErrorBox error={{message:pwError}}/>}
          {pwMsg&&<div style={{color:'#16a34a',fontWeight:600,marginBottom:10}}>{pwMsg}</div>}
          <button className="primary" type="submit">Update password</button>
        </form>
      </Panel>
    </>
  );
}
