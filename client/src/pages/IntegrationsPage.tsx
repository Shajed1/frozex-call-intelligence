import React,{useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {
  Heading,Panel,ErrorBox,Pending,Table,Badge,Empty,Modal,
  useData,useAction,date
} from '../components/Common';

export default function IntegrationsPage({role}:{role:string}){
  const q=useData('/integrations/status');
  const a=useAction();
  const [modal,setModal]=useState(false);

  return (
    <>
      <Heading
        title="Integrations"
        description="Delivery state and reconciliation for your existing Retell and n8n setup."
      >
        <button onClick={()=>q.refetch()}><RefreshCw size={16}/> Refresh</button>
        {role==='super_admin'&&(
          <button className="primary" onClick={()=>setModal(true)}>
            Sync history
          </button>
        )}
      </Heading>

      {a.error&&<ErrorBox error={{message:a.error}}/>}

      {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
        <>
          <div className="chartgrid" style={{ marginBottom: '1.25rem' }}>
            <Panel title="Database (MongoDB Atlas)">
              <div className="kv">
                <div>
                  <span>Connection status</span>
                  <b>
                    <Badge
                      value={
                        q.data.database?.connected
                          ? 'Connected'
                          : q.data.database?.status === 'reconnecting'
                          ? 'Reconnecting'
                          : 'Disconnected'
                      }
                    />
                  </b>
                </div>
                <div>
                  <span>Target database</span>
                  <b>{q.data.database?.dbName || 'frozex_call_intelligence_test'}</b>
                </div>
                <div>
                  <span>Wire latency</span>
                  <b>
                    {q.data.database?.latencyMs !== null && q.data.database?.latencyMs !== undefined && q.data.database.latencyMs >= 0
                      ? `${q.data.database.latencyMs} ms`
                      : 'Unavailable'}
                  </b>
                </div>
                <div>
                  <span>Durable spool buffer</span>
                  <b>
                    {q.data.database?.spooledEvents > 0
                      ? `${q.data.database.spooledEvents} pending recovery`
                      : 'Empty (All events synced)'}
                  </b>
                </div>
              </div>
            </Panel>
            <Panel title="Event Queue Worker">
              <div className="kv">
                <div>
                  <span>Worker state</span>
                  <b>
                    <Badge
                      value={
                        q.data.queueWorker?.status === 'active'
                          ? 'Active'
                          : q.data.queueWorker?.status === 'paused'
                          ? 'Paused (DB Offline)'
                          : q.data.queueWorker?.status === 'busy'
                          ? 'Processing'
                          : 'Idle'
                      }
                    />
                  </b>
                </div>
                <div>
                  <span>Processed events</span>
                  <b>{q.data.queueWorker?.processedCount ?? 0}</b>
                </div>
                <div>
                  <span>Processing failures</span>
                  <b>{q.data.queueWorker?.failedCount ?? 0}</b>
                </div>
                <div>
                  <span>Last cycle</span>
                  <b>{date(q.data.queueWorker?.lastPumpAt)}</b>
                </div>
              </div>
            </Panel>
          </div>

          <div className="chartgrid">
            <Panel title="n8n forwarding">
              <div className="kv">
                <div><span>Last accepted event</span><b>{date(q.data.last?.createdAt)}</b></div>
                <div><span>HMAC enforcement</span><b>{q.data.hmac?'Enabled':'Disabled'}</b></div>
              </div>
            </Panel>
            <Panel title="Retell AI">
              <div className="kv">
                <div><span>History API</span><b>{q.data.retellConfigured?'Configured — verify sync':'Not configured'}</b></div>
                <div><span>Approved agents / numbers</span><b>{q.data.agentCount} / {q.data.phoneCount}</b></div>
              </div>
            </Panel>
          </div>

          <Panel title="Webhook delivery queues">
            {q.data.counts?.length?(
              q.data.counts.map((v:any)=>(
                <div className="line" key={v._id}>
                  <Badge value={v._id}/>
                  <b>{v.count} events · {v.duplicates} duplicates</b>
                </div>
              ))
            ):<Empty text="No accepted events"/>}
          </Panel>

          <Panel title="Failed events">
            <Table
              rows={q.data.failed??[]}
              columns={[
                ["Event","kind"],
                ["Retries","attempts"],
                ["Error","error"]
              ]}
              action={role==='super_admin'?(r=>(
                <button onClick={()=>a.run('/integrations/events/'+r._id+'/replay','POST')}>
                  Replay
                </button>
              )):undefined}
            />
          </Panel>

          <Panel title="Reconciliation history">
            <Table
              rows={q.data.sync??[]}
              columns={[
                ["Started",r=>date(r.createdAt)],
                ["From",r=>date(r.from)],
                ["To",r=>date(r.to)],
                ["Records","processed"],
                ["State",r=><Badge value={r.state}/>]
              ]}
            />
          </Panel>
        </>
      )}

      {modal&&(
        <Modal
          title="Reconcile call history"
          fields={[
            {key:'from',label:'From (device timezone)',type:'datetime-local',required:true},
            {key:'to',label:'To (device timezone)',type:'datetime-local',required:true}
          ]}
          close={()=>setModal(false)}
          submit={v=>a.run('/integrations/reconcile','POST',v)}
        />
      )}
    </>
  );
}
