import React,{useState,type FormEvent,type ReactNode} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {
  PhoneCall,X,ChevronLeft,ChevronRight,
  LayoutDashboard,Users,ContactRound,Kanban,
  ChartNoAxesCombined,CalendarClock,FileBarChart,
  Plug,ShieldCheck,Settings,Bell
} from 'lucide-react';
import {api} from '../api';

export const nav=[
  ['Overview','/',LayoutDashboard],
  ['Call history','/calls',PhoneCall],
  ['Potential leads','/leads',Users],
  ['Contacts','/contacts',ContactRound],
  ['Sales pipeline','/pipeline',Kanban],
  ['Call analytics','/analytics',ChartNoAxesCombined],
  ['Follow-ups','/followups',CalendarClock],
  ['Reports','/reports',FileBarChart],
  ['Integrations','/integrations',Plug],
  ['Notifications','/notifications',Bell],
  ['Team management','/team',Users],
  ['Security & audit','/audit',ShieldCheck],
  ['Settings','/settings',Settings]
] as const;

export const stages=['New Lead','Contacted','Follow-up Required','Meeting Scheduled','Proposal Sent','Negotiation','Won','Lost','Archived'];
export const cats=['Potential Customer','General Inquiry','Existing Customer','Demo / Test Call','Sales Solicitation','Spam','Other','Unclassified'];
export const dateOptions=[
  ['all','All time (Every day)'],
  ['today','Today'],
  ['yesterday','Yesterday'],
  ['week','This week'],
  ['lastweek','Last week'],
  ['7d','Last 7 days'],
  ['30d','Last 30 days'],
  ['month','This month'],
  ['lastmonth','Last month'],
  ['90d','Last 90 days'],
  ['year','This year'],
  ['custom','Custom']
];
export const colors=['#0284c7','#38bdf8','#16a34a','#d97706','#64748b','#dc2626','#a78bfa','#cbd5e1'];

export const fmt=(x:any)=>x===null||x===undefined||x===''?'Not provided':typeof x==='boolean'?(x?'Yes':'No'):Array.isArray(x)?x.join(', '):String(x);
export const dur=(x:any)=>typeof x==='number'?`${Math.floor(x/60000)}m ${Math.floor(x/1000)%60}s`:'—';
export const date=(x:any)=>x?new Date(x).toLocaleString():'—';
export const title=(x:string)=>x.replaceAll('_',' ').replace(/^./,s=>s.toUpperCase());

export function ErrorBox({error}:{error:any}){
  return <div role="alert" className="error">{error?.message??'Request failed'}</div>;
}

export function Empty({text='No records to display.'}:{text?:string}){
  return (
    <div className="empty">
      <PhoneCall size={28}/>
      <strong>{text}</strong>
      <small>New records will appear when available.</small>
    </div>
  );
}

export function Pending(){
  return <div className="empty">Loading…</div>;
}

export function Badge({value}:{value:any}){
  const str = String(value);
  const isGood = /Qualified|Won|processed|completed|Connected|Active|Online/i.test(str) && !/Unqualified|Disconnected/i.test(str);
  const isWarn = /Pending|Review|Reconnecting|Paused|Idle/i.test(str);
  const isBad = /Disconnected|Failed|Error|Offline/i.test(str);
  return <span className={'badge '+(isGood?'good':isWarn?'warn':isBad?'error':'')}>{fmt(value)}</span>;
}

export function Panel({title:label,children,extra}:{title:string;children:ReactNode;extra?:ReactNode}){
  return (
    <section className="panel">
      <div className="panelhead">
        <h2>{label}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

export function Heading({title,description,children}:{title:string;description:string;children?:ReactNode}){
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}

export function DateFilter({value,onChange}:{value:string;onChange:(s:string)=>void}){
  return (
    <select aria-label="Date range" value={value} onChange={e=>onChange(e.target.value)}>
      {dateOptions.filter(x=>x[0]!=='custom').map(([k,v])=>(
        <option key={k} value={k}>{v}</option>
      ))}
    </select>
  );
}

export function Table({rows,columns,action}:{rows:any[];columns:[string,string|((r:any)=>ReactNode)][];action?:(r:any)=>ReactNode}){
  if(!rows.length)return <Empty/>;
  return (
    <div className="tablewrap">
      <table>
        <thead>
          <tr>
            {columns.map(([label])=><th key={label}>{label}</th>)}
            {action&&<th>Action</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(r=>(
            <tr key={r._id}>
              {columns.map(([label,k])=>(
                <td key={label} data-label={label}>{typeof k==='function'?k(r):fmt(r[k])}</td>
              ))}
              {action&&<td data-label="Action">{action(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({page,total,setPage}:{page:number;total:number;setPage:(p:number)=>void}){
  return (
    <div className="pagination">
      <small>{total} records</small>
      <button disabled={page===1} onClick={()=>setPage(page-1)}>
        <ChevronLeft size={16}/> Previous
      </button>
      <span>Page {page}</span>
      <button disabled={page*25>=total} onClick={()=>setPage(page+1)}>
        Next <ChevronRight size={16}/>
      </button>
    </div>
  );
}

export function Modal({title:label,fields,submit,close}:{
  title:string;
  fields:{key:string;label:string;type?:string;options?:string[];value?:string;required?:boolean}[];
  submit:(v:Record<string,any>)=>Promise<boolean>;
  close:()=>void;
}){
  const [busy,setBusy]=useState(false);
  return (
    <div className="overlay" onClick={close}>
      <form className="modal" onClick={e=>e.stopPropagation()} onSubmit={async(e:FormEvent<HTMLFormElement>)=>{
        e.preventDefault();
        const f=new FormData(e.currentTarget);
        const v:Record<string,any>={};
        for(const field of fields){
          const x=String(f.get(field.key)??'').trim();
          if(x)v[field.key]=field.type==='number'?Number(x):field.type==='datetime-local'?new Date(x).toISOString():x;
        }
        setBusy(true);
        try{
          if(await submit(v))close();
        }finally{
          setBusy(false);
        }
      }}>
        <div className="panelhead">
          <h2>{label}</h2>
          <button type="button" onClick={close} aria-label="Close"><X/></button>
        </div>
        {fields.map(f=>(
          <label key={f.key}>
            {f.label}
            {f.options?(
              <select name={f.key} defaultValue={f.value??''} required={f.required}>
                <option value="">Select</option>
                {f.options.map(x=><option key={x}>{x}</option>)}
              </select>
            ):(
              <input name={f.key} type={f.type??'text'} defaultValue={f.value??''} required={f.required}/>
            )}
          </label>
        ))}
        <button className="primary" disabled={busy}>Save</button>
      </form>
    </div>
  );
}

export function useData<T=any>(path:string){
  return useQuery<T>({
    queryKey:[path],
    queryFn:()=>api(path),
    refetchInterval:30000,
    staleTime:10000
  });
}

export function useAction(){
  const q=useQueryClient();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const run=async(path:string,method:string,body?:unknown)=>{
    setError('');
    setBusy(true);
    try{
      await api(path,method,body);
      await q.invalidateQueries();
      return true;
    }catch(e){
      setError((e as Error).message);
      return false;
    }finally{
      setBusy(false);
    }
  };
  return {error,busy,run};
}

export function permitted(path:string,role:string){
  if(['/team','/audit'].includes(path))return role==='super_admin';
  if(['/integrations','/settings'].includes(path))return ['super_admin','admin'].includes(role);
  if(['/calls','/contacts'].includes(path))return ['super_admin','admin','manager'].includes(role);
  if(['/leads','/pipeline','/followups'].includes(path))return role!=='viewer';
  if(['/','/analytics','/reports'].includes(path))return role!=='sales';
  return true;
}
