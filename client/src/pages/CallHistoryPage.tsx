import React,{useState} from 'react';
import {useLocation} from 'react-router-dom';
import {Search} from 'lucide-react';
import {
  Heading,Panel,DateFilter,ErrorBox,Pending,Table,Pagination,Badge,
  useData,cats,date,dur
} from '../components/Common';
import {useDebounce} from '../hooks/useDebounce';
import CallDetailPage from './CallDetailPage';

export default function CallHistoryPage(){
  const loc=useLocation();
  const p=new URLSearchParams(loc.search);
  const [searchInput,setSearchInput]=useState('');
  const [filter,setFilter]=useState(p.get('category')??'');
  const [status,setStatus]=useState(p.get('status')??'');
  const [range,setRange]=useState('all');
  const [page,setPage]=useState(1);
  const [selected,setSelected]=useState('');

  const debouncedSearch=useDebounce(searchInput,350);

  const queryParams=new URLSearchParams({
    q:debouncedSearch,
    date:range,
    page:String(page),
    ...(filter?{category:filter}:{}),
    ...(status?{status}:{})
  });

  const q=useData('/calls?'+queryParams.toString());

  return (
    <>
      <Heading
        title="Call history"
        description="Every eligible inbound conversation, including demo calls and general inquiries."
      />
      <Panel title="Inbound calls">
        <div className="filters">
          <div className="search">
            <Search size={16}/>
            <input
              aria-label="Search calls"
              placeholder="Call ID or phone number"
              value={searchInput}
              onChange={e=>{
                setSearchInput(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <DateFilter value={range} onChange={v=>{setRange(v);setPage(1);}}/>
          <select aria-label="Category" value={filter} onChange={e=>{setFilter(e.target.value);setPage(1);}}>
            <option value="">All categories</option>
            {cats.map(x=><option key={x}>{x}</option>)}
          </select>
          <select aria-label="Qualification" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}>
            <option value="">All qualifications</option>
            {['Pending Analysis','Qualified','Unqualified','Needs Review'].map(x=><option key={x}>{x}</option>)}
          </select>
        </div>

        {q.error?<ErrorBox error={q.error}/>:q.isPending?<Pending/>:(
          <>
            <Table
              rows={q.data.items??[]}
              columns={[
                ["Caller","caller"],
                ["Date",r=>date(r.startAt)],
                ["Duration",r=>dur(r.durationMs)],
                ["Category",r=><Badge value={r.category}/>],
                ["Qualification",r=><Badge value={r.qualification}/>],
                ["Status","status"]
              ]}
              action={r=><button onClick={()=>setSelected(r._id)}>Details</button>}
            />
            <Pagination page={page} total={q.data.total??0} setPage={setPage}/>
          </>
        )}
      </Panel>
      {selected&&<CallDetailPage id={selected} close={()=>setSelected('')}/>}
    </>
  );
}
