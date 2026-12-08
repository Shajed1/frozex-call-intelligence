import React,{useState} from 'react';
import {Plus} from 'lucide-react';
import {
  Heading,Panel,ErrorBox,Pending,Table,Badge,Modal,
  useData,useAction,date
} from '../components/Common';

export default function FollowupsPage(){
  const q=useData('/followups');
  const a=useAction();
  const [modal,setModal]=useState(false);

  return (
    <>
      <Heading title="Follow-ups" description="Track customer commitments and next actions.">
        <button className="primary" onClick={()=>setModal(true)}>
          <Plus size={16}/> Add follow-up
        </button>
      </Heading>

      {a.error&&<ErrorBox error={{message:a.error}}/>}

      <Panel title="Tasks">
        {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
          <Table
            rows={q.data.items??[]}
            columns={[
              ["Task","title"],
              ["Lead ID","leadId"],
              ["Due",r=>date(r.dueAt)],
              ["Status",r=><Badge value={r.completed?'Completed':'Pending'}/>]
            ]}
            action={r=>(
              <button onClick={()=>a.run('/followups/'+r._id,'PATCH',{completed:!r.completed})}>
                {r.completed?'Reopen':'Complete'}
              </button>
            )}
          />
        )}
      </Panel>

      {modal&&(
        <Modal
          title="Schedule follow-up"
          fields={[
            {key:'leadId',label:'Lead ID',required:true},
            {key:'title',label:'Task',required:true},
            {key:'dueAt',label:'Due date (device timezone)',type:'datetime-local',required:true}
          ]}
          close={()=>setModal(false)}
          submit={v=>a.run('/followups','POST',v)}
        />
      )}
    </>
  );
}
