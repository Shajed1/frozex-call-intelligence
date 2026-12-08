import React from 'react';
import {
  Heading,Panel,ErrorBox,Pending,Table,
  useData,date,title
} from '../components/Common';

export default function AuditPage(){
  const q=useData('/audit-logs');

  return (
    <>
      <Heading title="Security & audit" description="Review administrative and sensitive record activity."/>
      <Panel title="Recent audit activity">
        {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
          <Table
            rows={q.data.items??[]}
            columns={[
              ["Time",r=>date(r.createdAt)],
              ["Actor","actor"],
              ["Action",r=>title(r.action)],
              ["Resource","resource"]
            ]}
          />
        )}
      </Panel>
    </>
  );
}
