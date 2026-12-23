import { useState } from 'react';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core/components/ui/card';
import { Label } from '@/core/components/ui/label';
import { Textarea } from '@/core/components/ui/textarea';
import firebaseFile from '../../firebase.json?url';
import rulesFile from '../../firestore.rules?url';
import indexesFile from '../../firestore.indexes.json?url';
import { parseTeamProject, saveTeamProject } from './teamFirebaseProject';

export function TeamProjectSetup({ onCancel, saved }: { onCancel?: () => void; saved: boolean }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  function apply(forget: boolean) {
    try {
      saveTeamProject(forget ? undefined : parseTeamProject(text));
      // Start a fresh Firebase app even when correcting settings for the same project.
      window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this project.');
    }
  }

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="text-2xl">Connect your team’s Firebase project</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <details className="rounded-md border px-4">
          <summary className="cursor-pointer font-medium">Setting up a new database?</summary>
          <ol className="grid list-decimal gap-3 pb-4 pl-4 text-sm leading-relaxed">
            <li>
              In the{' '}
              <a href="https://console.firebase.google.com/" target="_blank" rel="noreferrer">
                Firebase console
              </a>
              , open your team’s project. If you need a Web app, choose Project Overview → Add app →
              Web (<code>&lt;/&gt;</code>). Name it Maneuver and select Register app.
            </li>
            <li>
              Open Databases &amp; Storage → Firestore → Create database. Choose Standard edition,
              keep (default) and choose a location carefully. You can’t change it later. Select
              Start in production mode → Next. Skip scheduled backups and select Create. Maneuver
              creates the collections.
            </li>
            <li>
              Open Security → Authentication → Get started → Sign-in method. Enable Google for team
              leads, confirm the project name and support email, then select Save.
            </li>
            <li>
              Choose Add new provider → Anonymous for scouts. Turn on Enable, leave Auto clean-up
              off and select Save. Check that both providers say Enabled.
            </li>
            <li>
              In Authentication → Settings → Authorized domains, add{' '}
              <strong className="break-all">{window.location.hostname}</strong> if you trust this
              site and it isn’t listed yet.
            </li>
            <li>
              Download{' '}
              <a download="firestore.rules" href={rulesFile}>
                firestore.rules
              </a>{' '}
              and open it in a text editor. In your new project, open Firestore → Rules, replace the
              starter rules with the whole file and select Publish. For an existing database, ask
              its administrator to merge the rules first.
            </li>
          </ol>
          <details className="pb-4 text-sm">
            <summary className="cursor-pointer font-medium">
              Command-line alternative for mentors
            </summary>
            <p>
              To deploy from a terminal instead, save firestore.rules and these two files in a new
              folder.
            </p>
            <div className="flex flex-wrap gap-3 py-2">
              <a download="firebase.json" href={firebaseFile}>
                firebase.json
              </a>
              <a download="firestore.indexes.json" href={indexesFile}>
                firestore.indexes.json
              </a>
            </div>
            Ask a mentor with Node.js installed to run these commands in that folder. Replace
            YOUR_PROJECT_ID with your project ID. For an existing database, review the rules first
            because this replaces them.
            <pre className="mt-2 overflow-auto rounded-md bg-muted p-3 text-xs">
              {
                'npx firebase-tools login\nnpx firebase-tools deploy --only "firestore:rules,firestore:indexes" --project YOUR_PROJECT_ID'
              }
            </pre>
          </details>
        </details>
        <div className="grid gap-2">
          <Label htmlFor="team-firebase-config">Firebase Web app settings</Label>
          <p id="config-help" className="text-sm text-muted-foreground">
            On Add Firebase SDK, select only the lines from{' '}
            <code>const firebaseConfig = {'{'}</code> through <code>{'};'}</code>. Skip the install
            command and initialization code. To find this again, open Project settings → General →
            Your apps → Web app → Config. Never paste a private key or service account file.
          </p>
          <Textarea
            id="team-firebase-config"
            aria-describedby="config-help"
            spellCheck={false}
            className="h-44 w-full min-w-0 resize-y overflow-auto font-mono text-sm"
            placeholder="const firebaseConfig = { ... };"
            value={text}
            onChange={event => {
              setText(event.target.value);
              setError('');
            }}
          />
        </div>
        <p className="text-sm text-muted-foreground">
          This browser will remember your settings. On another device, paste them again and sign in
          with the same Google account to find your team space.
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button disabled={!text.trim()} onClick={() => apply(false)}>
          Use this project
        </Button>
        {onCancel && (
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {saved && (
          <Button variant="ghost" onClick={() => apply(true)}>
            Forget this project on this browser
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
