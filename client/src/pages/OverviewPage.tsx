import React,{useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  PhoneIncoming,UserRoundCheck,Users,Clock,
  Headset,CalendarClock,RefreshCw,ArrowUpRight
} from 'lucide-react';
import {
  Heading,DateFilter,Pending,ErrorBox,Panel,Empty,Table,
  useData,dur,fmt,title,colors
} from '../components/Common';
import {CallActivityChart,CallClassificationChart} from '../components/Charts';

export default function OverviewPage({analytics=false}:{analytics?:boolean}){
  // Default to 'all' so every day's record is displayed continuously
  const [range,setRange]=useState('all');
  const q=useData('/dashboard/overview?date='+range);
  const go=useNavigate();
  const m=q.data?.metrics;
  const cards=m?[
    ['Inbound calls',m.total,PhoneIncoming,'/calls'],
    ['Potential customer calls',m.potential,UserRoundCheck,'/calls?category=Potential%20Customer'],
    ['Unique callers',m.unique,Users,'/calls'],
    ['Analysis pending',m.pending,Clock,'/calls?status=Pending%20Analysis'],
    ['Average duration',dur(m.average),Clock,'/calls'],
    ['Talk time',dur(m.duration),Headset,'/calls'],
    ['Lead records (all time)',m.leadCount,Users,'/leads'],
    ['Pending follow-ups',m.followups,CalendarClock,'/followups']
  ]:[];

  return (
    <>
      <Heading title={analytics?'Call analytics':'Overview'} description="Live operational insight into your AI receptionist.">
        <DateFilter value={range} onChange={setRange}/>
        <button onClick={()=>q.refetch()}><RefreshCw size={15}/> Refresh</button>
      </Heading>
      {q.isPending?<Pending/>:q.error?<ErrorBox error={q.error}/>:(
        <>
          <div className="context"><span className="dot"/> Reporting timezone: {q.data.timezone} · Continuous everyday recordings</div>
          <div className="kpis">
            {cards.map(([label,val,Icon,path]:any)=>(
              <button className="kpi" key={label} onClick={()=>go(path)}>
                <span className="kpiname">{label}<span className="kpiicon"><Icon size={19}/></span></span>
                <b>{val}</b>
                <small>View details <ArrowUpRight size={13}/></small>
              </button>
            ))}
          </div>
          <div className="chartgrid">
            <Panel title="Incoming call activity" extra={<small>Calls vs qualified</small>}>
              {q.data.trend?.length?(
                <CallActivityChart data={q.data.trend}/>
              ):<Empty text="No call activity in this period"/>}
            </Panel>
            <Panel title="Call classification">
              {q.data.classes?.length?(
                <>
                  <CallClassificationChart data={q.data.classes} colors={colors}/>
                  {q.data.classes.map((x:any,i:number)=>(
                    <button className="legend" key={x._id} onClick={()=>go('/calls?category='+encodeURIComponent(x._id))}>
                      <i style={{background:colors[i%colors.length]}}/>{x._id}<b>{x.count}</b>
                    </button>
                  ))}
                </>
              ):<Empty text="No classified calls"/>}
            </Panel>
          </div>

          <Panel title="Everyday call records" extra={<small>Daily operational log across all dates</small>}>
            {q.data.daily?.length?(
              <Table
                rows={q.data.daily}
                columns={[
                  ["Date",r=>r._id],
                  ["Inbound calls","calls"],
                  ["Potential customers",r=>r.potential??0],
                  ["Qualified leads","qualified"],
                  ["Total talk time",r=>dur(r.duration)],
                  ["Avg duration",r=>dur(r.calls>0?Math.round((r.duration||0)/r.calls):0)]
                ]}
                action={r=>(
                  <button onClick={()=>go('/calls?date=custom&from='+r._id+'&to='+r._id)}>
                    View calls <ArrowUpRight size={13}/>
                  </button>
                )}
              />
            ):<Empty text="No daily activity recorded yet"/>}
          </Panel>

          <div className="chartgrid">
            <Panel title="Call totals by period">
              <div className="periods">
                {Object.entries(q.data.periods??{}).map(([k,v])=>(
                  <div key={k}>
                    <span>{title(k)}</span>
                    <b>{fmt(v)}</b>
                  </div>
                ))}
              </div>
            </Panel>
            <Panel title="Sentiment distribution">
              {q.data.sentiment?.length?q.data.sentiment.map((x:any)=>(
                <div className="line" key={String(x._id)}>{x._id??'Unknown'}<b>{x.count}</b></div>
              )):<Empty text="No sentiment data"/>}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
