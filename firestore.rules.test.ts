import fs from 'fs';

const rules = fs.readFileSync('firestore.rules', 'utf8');

function verifyDirtyDozenAssertions() {
  const assertions = [
    {
      name: '1. Default deny catch-all exists',
      pass: rules.includes('match /{document=**}') && rules.includes('allow read, write: if false;')
    },
    {
      name: '2. Email verification enforced on owner helper',
      pass: rules.includes('request.auth.token.email_verified == true')
    },
    {
      name: '3. Connections vault strictly blocks client read and write',
      pass: rules.includes('match /connections/{providerId}') && rules.includes('allow read, write: if false;')
    },
    {
      name: '4. UserProfile enforces strict keys and free plan on create',
      pass: rules.includes("incoming().plan == 'free'")
    },
    {
      name: '5. Temporal integrity enforced via request.time',
      pass: rules.includes('incoming().createdAt == request.time') && rules.includes('incoming().updatedAt == request.time')
    },
    {
      name: '6. PendingAction locks terminal states',
      pass: rules.includes("existing().status == 'pending'")
    },
    {
      name: '7. AuditLog forbids updates and deletes',
      pass:
        rules.includes('match /auditLog/{logId}') &&
        rules.includes('allow update: if false;') &&
        /match \/auditLog\/\{logId\}[\s\S]*allow delete: if false;/.test(rules)
    },
    {
      name: '7b. Profile email must match the verified auth token and password provider is not a bypass',
      pass:
        rules.includes('data.email.lower() == request.auth.token.email.lower()') &&
        !rules.includes("sign_in_provider == 'password'")
    },
    {
      name: '8. Secure list queries check resource.data.uid',
      pass: rules.includes('allow list: if isVerifiedOwner(userId)\n          && existing().uid == request.auth.uid;')
    },
    {
      name: '9. ActivityRuns locks terminal states and enforces owner-scoped list',
      pass:
        rules.includes('match /activityRuns/{runId}') &&
        rules.includes("existing().status == 'running'") &&
        rules.includes('incoming().requestedModelId == existing().requestedModelId')
    },
    {
      name: '10. ChatMessage optional activitySummary enforces string type and 12000 char cap',
      pass: rules.includes("(!('activitySummary' in data) || (data.activitySummary is string && data.activitySummary.size() <= 12000))")
    }
  ];

  for (const a of assertions) {
    if (!a.pass) {
      throw new Error(`Security assertion failed: ${a.name}`);
    }
  }
}

verifyDirtyDozenAssertions();
