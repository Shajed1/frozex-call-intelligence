import React,{useState} from 'react';
import {Plus} from 'lucide-react';
import {
  Heading,Panel,ErrorBox,Pending,Table,Modal,
  useData,useAction,fmt
} from '../components/Common';

export default function TeamPage(){
  const q=useData('/users');
  const a=useAction();
  const [modal,setModal]=useState(false);

  return (
    <>
      <Heading title="Team management" description="Administrator-controlled accounts and role access.">
        <button className="primary" onClick={()=>setModal(true)}>
          <Plus size={16}/> Create user
        </button>
      </Heading>

      {a.error&&<ErrorBox error={{message:a.error}}/>}

      <Panel title="Team members">
        {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
          <Table
            rows={q.data.items??[]}
            columns={[
              ["Name","name"],
              ["Email","email"],
              ["Role",r=>r.role==='super_admin'?r.role:(
                <select
                  aria-label="Change role"
                  value={r.role}
                  onChange={e=>a.run('/users/'+r._id,'PATCH',{role:e.target.value})}
                >
                  {['admin','manager','sales','viewer'].map(x=><option key={x}>{x}</option>)}
                </select>
              )],
              ["Active",r=>fmt(r.active)]
            ]}
            action={r=>r.role!=='super_admin'?(
              <button onClick={()=>a.run('/users/'+r._id,'PATCH',{active:!r.active})}>
                {r.active?'Disable':'Enable'}
              </button>
            ):null}
          />
        )}
      </Panel>

      {modal&&(
        <Modal
          title="Create private account"
          fields={[
            {key:'name',label:'Name',required:true},
            {key:'email',label:'Email',type:'email',required:true},
            {key:'password',label:'Initial password (16+ characters)',type:'password',required:true},
            {key:'role',label:'Role',options:['admin','manager','sales','viewer'],required:true}
          ]}
          close={()=>setModal(false)}
          submit={v=>a.run('/users','POST',v)}
        />
      )}
    </>
  );
}
