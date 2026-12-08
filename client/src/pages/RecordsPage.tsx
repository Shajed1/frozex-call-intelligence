import React,{useState} from 'react';
import {Search,Plus} from 'lucide-react';
import {
  Heading,Panel,ErrorBox,Pending,Table,Pagination,Badge,Modal,
  useData,useAction,fmt,stages
} from '../components/Common';
import {useDebounce} from '../hooks/useDebounce';

export default function RecordsPage({
  kind,
  pipeline=false,
  role
}:{
  kind:'leads'|'contacts';
  pipeline?:boolean;
  role:string;
}){
  const [searchInput,setSearchInput]=useState('');
  const [page,setPage]=useState(1);
  const [modal,setModal]=useState<any>(null);

  const debouncedSearch=useDebounce(searchInput,350);

  const q=useData('/'+kind+'?'+new URLSearchParams({
    q:debouncedSearch,
    page:String(page)
  }));
  const a=useAction();

  const fields=kind==='leads'?[
    {key:'name',label:'Name'},
    {key:'phone',label:'Phone (E.164)'},
    {key:'email',label:'Email',type:'email'},
    {key:'service',label:'Service'},
    {key:'details',label:'Project details'},
    {key:'stage',label:'Pipeline stage',options:stages},
    {key:'notes',label:'Internal notes'},
    {key:'assignedTo',label:'Assigned user ID'},
    {key:'value',label:'Deal value',type:'number'},
    {key:'currency',label:'Currency',options:['CAD','USD','BDT']}
  ]:[
    {key:'name',label:'Name'},
    {key:'phone',label:'Phone (E.164)',required:true},
    {key:'email',label:'Email',type:'email'},
    {key:'company',label:'Company'},
    {key:'notes',label:'Notes'}
  ];

  return (
    <>
      <Heading
        title={pipeline?'Sales pipeline':kind==='leads'?'Potential leads':'Contacts'}
        description={pipeline?'Move opportunities through your sales process.':'Manage records and customer relationships.'}
      >
        {role!=='sales'&&(
          <button className="primary" onClick={()=>setModal({})}>
            <Plus size={16}/> Add {kind==='leads'?'lead':'contact'}
          </button>
        )}
      </Heading>

      {a.error&&<ErrorBox error={{message:a.error}}/>}

      <Panel title={pipeline?'Pipeline stages':'All '+kind}>
        <div className="filters">
          <div className="search">
            <Search size={16}/>
            <input
              aria-label="Search records"
              value={searchInput}
              onChange={e=>{
                setSearchInput(e.target.value);
                setPage(1);
              }}
              placeholder="Search records"
            />
          </div>
        </div>

        {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
          <>
            {pipeline?(
              <div className="kanban">
                {stages.map(s=>(
                  <section key={s}>
                    <h3>{s}</h3>
                    {(q.data.items??[])
                      .filter((r:any)=>r.stage===s)
                      .map((r:any)=>(
                        <article key={r._id}>
                          <b>{fmt(r.name)}</b>
                          <p>{fmt(r.service)}</p>
                          <select
                            aria-label="Move stage"
                            value={r.stage}
                            onChange={e=>a.run('/leads/'+r._id,'PATCH',{stage:e.target.value})}
                          >
                            {stages.map(x=><option key={x}>{x}</option>)}
                          </select>
                        </article>
                      ))}
                  </section>
                ))}
              </div>
            ):(
              <Table
                rows={q.data.items??[]}
                columns={kind==='leads'?[
                  ["Name","name"],
                  ["Phone","phone"],
                  ["Email","email"],
                  ["Service","service"],
                  ["Stage",r=><Badge value={r.stage}/>]
                ]:[
                  ["Name","name"],
                  ["Phone","phone"],
                  ["Email","email"],
                  ["Company","company"]
                ]}
                action={r=><button onClick={()=>setModal(r)}>Edit</button>}
              />
            )}
            <Pagination page={page} total={q.data.total??0} setPage={setPage}/>
          </>
        )}
      </Panel>

      {modal&&(
        <Modal
          title={(modal._id?'Edit ':'New ')+(kind==='leads'?'lead':'contact')}
          fields={fields
            .filter(f=>!(modal._id&&kind==='contacts'&&f.key==='phone')&&!(role==='sales'&&['assignedTo','value','currency'].includes(f.key)))
            .map(f=>({...f,value:modal[f.key]===undefined?'':String(modal[f.key])}))}
          close={()=>setModal(null)}
          submit={v=>a.run('/'+kind+(modal._id?'/'+modal._id:''),modal._id?'PATCH':'POST',v)}
        />
      )}
    </>
  );
}
