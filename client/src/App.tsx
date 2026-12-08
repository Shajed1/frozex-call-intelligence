import React,{useState,useEffect,lazy,Suspense,type ReactNode} from 'react';
import {Routes,Route,NavLink,Navigate,useLocation} from 'react-router-dom';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {
  Menu,Headset,Bell,PanelLeftClose,LogOut
} from 'lucide-react';
import {api,setCsrf} from './api';
import {nav,permitted,title,Heading,Pending} from './components/Common';

// Route-based code splitting
const OverviewPage=lazy(()=>import('./pages/OverviewPage'));
const CallHistoryPage=lazy(()=>import('./pages/CallHistoryPage'));
const RecordsPage=lazy(()=>import('./pages/RecordsPage'));
const FollowupsPage=lazy(()=>import('./pages/FollowupsPage'));
const ReportsPage=lazy(()=>import('./pages/ReportsPage'));
const IntegrationsPage=lazy(()=>import('./pages/IntegrationsPage'));
const TeamPage=lazy(()=>import('./pages/TeamPage'));
const AuditPage=lazy(()=>import('./pages/AuditPage'));
const SettingsPage=lazy(()=>import('./pages/SettingsPage'));
const NotificationsPage=lazy(()=>import('./pages/NotificationsPage'));
const LegalPage=lazy(()=>import('./pages/LegalPage'));
const LoginPage=lazy(()=>import('./pages/LoginPage'));

export default function App(){
  const qc=useQueryClient();
  const [open,setOpen]=useState(false);
  const [collapsed,setCollapsed]=useState(false);
  const loc=useLocation();

  const q=useQuery({
    queryKey:['auth'],
    queryFn:async()=>{
      const r=await api('/auth/me');
      setCsrf(r.csrf);
      return r;
    },
    retry:false,
    staleTime:60000
  });

  // Server-Sent Events (SSE) with graceful auto-reconnect and query recovery
  useEffect(()=>{
    if(!q.data?.user)return;
    let es: EventSource | null = null;
    let retryDelay = 1000;
    let timer: any = null;
    let active = true;

    function connect() {
      if (!active) return;
      es = new EventSource('/api/v1/dashboard/events');

      es.onopen = () => {
        retryDelay = 1000; // Reset backoff on successful open
        qc.invalidateQueries(); // Refresh views on connection established
      };

      es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data?.type === 'ping') return;
          qc.invalidateQueries();
        } catch {
          // ignore parse errors
        }
      };

      es.onerror = () => {
        if (es) {
          es.close();
          es = null;
        }
        if (!active) return;
        // Bounded exponential backoff: 1s, 2s, 4s, max 10s
        timer = setTimeout(() => {
          retryDelay = Math.min(10000, retryDelay * 2);
          connect();
        }, retryDelay);
      };
    }

    connect();

    return ()=>{
      active = false;
      if (timer) clearTimeout(timer);
      if (es) es.close();
    };
  },[q.data?.user,qc]);

  if(loc.pathname==='/privacy')return <Suspense fallback={<Pending/>}><LegalPage/></Suspense>;
  if(loc.pathname==='/terms')return <Suspense fallback={<Pending/>}><LegalPage terms/></Suspense>;
  if(q.isPending)return <Pending/>;
  if(!q.data)return <Suspense fallback={<Pending/>}><LoginPage onLogin={()=>q.refetch()}/></Suspense>;

  const role=q.data.user.role;
  const guard=(path:string,element:ReactNode)=>
    permitted(path,role)?element:<Navigate to={role==='sales'?'/leads':'/'} replace/>;

  return (
    <div className={'shell '+(collapsed?'collapsed':'')}>
      <aside className={'sidebar '+(open?'open':'')}>
        <div className="brand">
          <div className="brandmark"><Headset size={22}/></div>
          <div>FROZEX<small>CALL INTELLIGENCE</small></div>
        </div>
        <div className="navlabel">WORKSPACE</div>
        <nav>
          {nav.filter(([,p])=>permitted(p,role)).map(([label,p,Icon])=>(
            <NavLink title={label} key={p} end={p==='/'} to={p} onClick={()=>setOpen(false)}>
              <Icon size={18}/>
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidefooter">
          <span className="dot"/> Private workspace
          <small>FROZEX · v0.1</small>
        </div>
      </aside>

      {open&&<div className="mobileback" onClick={()=>setOpen(false)}/>}

      <div className="workspace">
        <header>
          <div className="top-left">
            <button className="mobilemenu" onClick={()=>setOpen(!open)} aria-label="Open navigation">
              <Menu/>
            </button>
            <button className="desktopmenu" onClick={()=>setCollapsed(!collapsed)} aria-label="Toggle sidebar">
              <PanelLeftClose size={19}/>
            </button>
            <span>Workspace <span className="slash">/</span> {nav.find(x=>x[1]===loc.pathname)?.[0]??'CRM'}</span>
          </div>
          <div className="profile">
            <NavLink to="/notifications" aria-label="Notifications">
              <Bell size={19}/>
            </NavLink>
            <div className="avatar">
              {q.data.user.name?.slice(0,1)?.toUpperCase()??'F'}
            </div>
            <div className="identity">
              <b>{q.data.user.name}</b>
              <small>{title(role)}</small>
            </div>
            <button
              title="Sign out"
              onClick={async()=>{
                try{
                  await api('/auth/logout','POST');
                  setCsrf('');
                  qc.clear();
                  await q.refetch();
                }catch{
                  window.alert('Logout failed; retry.');
                }
              }}
            >
              <LogOut size={18}/>
            </button>
          </div>
        </header>

        <main className="content">
          <Suspense fallback={<Pending/>}>
            <Routes>
              <Route path="/" element={guard('/',<OverviewPage/>)}/>
              <Route path="/analytics" element={guard('/analytics',<OverviewPage analytics/>)}/>
              <Route path="/calls" element={guard('/calls',<CallHistoryPage/>)}/>
              <Route path="/leads" element={guard('/leads',<RecordsPage kind="leads" role={role}/>)}/>
              <Route path="/contacts" element={guard('/contacts',<RecordsPage kind="contacts" role={role}/>)}/>
              <Route path="/pipeline" element={guard('/pipeline',<RecordsPage kind="leads" pipeline role={role}/>)}/>
              <Route path="/followups" element={guard('/followups',<FollowupsPage/>)}/>
              <Route path="/reports" element={guard('/reports',<ReportsPage role={role}/>)}/>
              <Route path="/integrations" element={guard('/integrations',<IntegrationsPage role={role}/>)}/>
              <Route path="/notifications" element={<NotificationsPage role={role}/>}/>
              <Route path="/team" element={guard('/team',<TeamPage/>)}/>
              <Route path="/audit" element={guard('/audit',<AuditPage/>)}/>
              <Route path="/settings" element={guard('/settings',<SettingsPage/>)}/>
              <Route path="*" element={
                <>
                  <Heading title="404 — page not found" description="This page is not available."/>
                  <NavLink to="/">Back to workspace</NavLink>
                </>
              }/>
            </Routes>
          </Suspense>
          <footer>
            © FROZEX · Private application <span><NavLink to="/privacy">Privacy</NavLink> · <NavLink to="/terms">Terms</NavLink></span>
          </footer>
        </main>
      </div>
    </div>
  );
}
