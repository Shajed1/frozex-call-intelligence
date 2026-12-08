import React,{useState} from 'react';
import {
  Heading,DateFilter,Panel,ErrorBox,Pending,
  useData,title,fmt
} from '../components/Common';

export default function ReportsPage({role}:{role:string}){
  const [range,setRange]=useState('30d');
  const q=useData('/reports?date='+range);

  return (
    <>
      <Heading
        title="Reports"
        description="Preview and export eligible call records without customer identifiers."
      >
        <DateFilter value={range} onChange={setRange}/>
        {['super_admin','admin'].includes(role)&&(
          <>
            <a className="primary button" href={'/api/v1/reports/export?date='+range}>
              Export CSV
            </a>
            <a className="button" href={'/api/v1/reports/pdf?date='+range} target="_blank" rel="noopener noreferrer">
              Print / PDF
            </a>
          </>
        )}
      </Heading>

      <Panel title="Report preview">
        {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
          <div className="kv">
            {Object.entries(q.data.metrics??{}).map(([k,v])=>(
              <div key={k}>
                <span>{title(k)}</span>
                <b>{fmt(v)}</b>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}
