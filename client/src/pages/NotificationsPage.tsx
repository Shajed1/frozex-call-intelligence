import React from 'react';
import {NavLink} from 'react-router-dom';
import {
  Heading,Panel,ErrorBox,Pending,
  useData,date
} from '../components/Common';

export default function NotificationsPage({role}:{role:string}){
  const q=useData('/notifications');

  return (
    <>
      <Heading
        title="Notifications"
        description="Operational tasks, integration alerts, and pending reviews."
      />

      <Panel title="Active alerts & tasks">
        {q.isPending?<Pending/>:q.error?<ErrorBox error={q.error}/>:(
          <>
            {q.data?.items?.length?(
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                {q.data.items.map((item:any,idx:number)=>(
                  <div key={idx} className="line" style={{alignItems:'flex-start',padding:'10px 0'}}>
                    <div>
                      <strong>{item.title}</strong>
                      <p style={{fontSize:13,color:'var(--muted)',marginTop:3}}>{item.description}</p>
                      {item.createdAt&&<small>{date(item.createdAt)}</small>}
                    </div>
                    {item.link&&(
                      <NavLink to={item.link} className="button" style={{fontSize:12,padding:'4px 8px'}}>
                        View
                      </NavLink>
                    )}
                  </div>
                ))}
              </div>
            ):(
              <p className="muted">No unread alerts or overdue tasks at this time.</p>
            )}
          </>
        )}
      </Panel>

      <Panel title="Workspace shortcuts">
        <p className="muted" style={{marginBottom:12}}>
          Quick access to operational queues:
        </p>
        <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
          {role!=='viewer'&&<NavLink to="/followups" className="button">Open follow-ups</NavLink>}
          {['super_admin','admin'].includes(role)&&<NavLink to="/integrations" className="button">Review delivery failures</NavLink>}
          {role!=='sales'&&<NavLink to="/calls?status=Pending%20Analysis" className="button">Calls pending analysis</NavLink>}
        </div>
      </Panel>
    </>
  );
}
