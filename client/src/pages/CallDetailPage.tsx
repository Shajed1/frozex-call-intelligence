import React,{useState} from 'react';
import {X,Play,Square} from 'lucide-react';
import {
  ErrorBox,Pending,Empty,useData,useAction,
  fmt,dur,date,title,cats
} from '../components/Common';
import {api} from '../api';

export default function CallDetailPage({id,close}:{id:string;close:()=>void}){
  const q=useData('/calls/'+id);
  const a=useAction();
  const [trans,setTrans]=useState('');
  const [category,setCategory]=useState('');
  const [qualification,setQualification]=useState('');
  const [playing,setPlaying]=useState(false);
  const [audioUrl,setAudioUrl]=useState('');

  return (
    <div className="overlay" onClick={close}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label="Call details" onClick={e=>e.stopPropagation()}>
        <div className="panelhead">
          <h2>Conversation details</h2>
          <button onClick={close} aria-label="Close"><X/></button>
        </div>
        {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
          <>
            <h3>{fmt(q.data.caller)}</h3>
            <small>{q.data.providerCallId}</small>
            <div className="kv">
              {Object.entries(q.data.metadata??{}).map(([k,v])=>(
                <div key={k}>
                  <span>{title(k)}</span>
                  <b>{/timestamp/.test(k)?date(v):fmt(v)}</b>
                </div>
              ))}
            </div>

            <h3>Post-call analysis</h3>
            {q.data.analysis&&Object.keys(q.data.analysis).length?(
              <div className="kv">
                {Object.entries(q.data.analysis).map(([k,v])=>(
                  <div key={k}>
                    <span>{title(k)}</span>
                    <b>{fmt(v)}</b>
                  </div>
                ))}
              </div>
            ):<Empty text="Analysis pending"/>}

            <h3>Manual review</h3>
            <div className="filters">
              <select
                aria-label="Category override"
                value={category||q.data.category}
                onChange={e=>setCategory(e.target.value)}
              >
                {cats.map(x=><option key={x}>{x}</option>)}
              </select>
              <select
                aria-label="Qualification override"
                value={qualification||q.data.qualification}
                onChange={e=>setQualification(e.target.value)}
              >
                {['Pending Analysis','Qualified','Unqualified','Needs Review'].map(x=><option key={x}>{x}</option>)}
              </select>
              <button
                disabled={a.busy}
                onClick={()=>a.run('/calls/'+id+'/classification','PATCH',{
                  category:category||q.data.category,
                  qualification:qualification||q.data.qualification
                })}
              >
                Save review
              </button>
            </div>
            {a.error&&<ErrorBox error={{message:a.error}}/>}

            {q.data.recordingAvailable&&(
              <div style={{marginTop:14}}>
                <button
                  type="button"
                  onClick={async()=>{
                    try{
                      if(audioUrl){
                        setPlaying(!playing);
                      }else{
                        const rec=await api('/calls/'+id+'/recording');
                        if(rec?.url){
                          setAudioUrl(rec.url);
                          setPlaying(true);
                        }
                      }
                    }catch(e){
                      window.alert((e as Error).message);
                    }
                  }}
                >
                  {playing?<Square size={15}/>:<Play size={15}/>} {playing?'Stop audio':'Play recording'}
                </button>
                {audioUrl&&playing&&(
                  <audio controls autoPlay src={audioUrl} style={{width:'100%',marginTop:8}} onEnded={()=>setPlaying(false)}/>
                )}
              </div>
            )}

            {q.data.transcriptAvailable&&(
              <div style={{marginTop:14}}>
                <button onClick={async()=>{
                  try{
                    const r=await api('/calls/'+id+'/transcript');
                    setTrans(r.transcript??'No transcript');
                  }catch(e){
                    setTrans((e as Error).message);
                  }
                }}>
                  Load transcript
                </button>
              </div>
            )}
            {trans&&<pre className="transcript">{trans}</pre>}
          </>
        )}
      </div>
    </div>
  );
}
