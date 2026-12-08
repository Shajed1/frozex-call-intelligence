import React from 'react';
import {NavLink} from 'react-router-dom';

export default function LegalPage({terms=false}:{terms?:boolean}){
  return (
    <div className="legal">
      <h1>{terms?'Terms of use':'Privacy notice'}</h1>
      <p className="muted">Draft for internal review — not a verified legal compliance statement.</p>
      {terms?(
        <>
          <h2>Authorized use</h2>
          <p>
            Access is restricted to approved FROZEX personnel. Use records only for authorized business purposes.
            Do not share credentials, private call data or exports with unauthorized parties.
          </p>
          <h2>Accuracy</h2>
          <p>
            AI classifications and summaries can be inaccurate; review before relying on them for customer decisions.
          </p>
        </>
      ):(
        <>
          <h2>Information processed</h2>
          <p>
            This private system processes telephone metadata, caller contact details and AI call analysis for customer
            relationship management. Transcripts may be stored when enabled. Recordings are not stored by this version.
          </p>
          <h2>Service providers</h2>
          <p>
            Retell AI, Twilio and n8n process calls and integration data. Access is restricted to authorized personnel.
            Retention, recording notice and consent procedures require review for the actual deployment and applicable
            Canadian privacy law.
          </p>
          <h2>Questions and requests</h2>
          <p>Contact your FROZEX administrator for access, correction or deletion requests.</p>
        </>
      )}
      <NavLink to="/">Return to workspace</NavLink>
    </div>
  );
}
