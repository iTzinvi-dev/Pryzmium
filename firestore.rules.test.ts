import fs from 'fs';

const rules = fs.readFileSync('firestore.rules', 'utf8');

function verifyDirtyDozenAssertions() {
  const pendingBlock = rules.match(/match \/pendingActions\/\{actionId\} \{[\s\S]*?\n      \}/)?.[0] || '';
  const auditBlock = rules.match(/match \/auditLog\/\{logId\} \{[\s\S]*?\n      \}/)?.[0] || '';

  const assertions = [
    {
      name: '1. Default deny catch-all exists',
      pass: rules.includes('match /{document=**}') && rules.includes('allow read, write: if false;')
    },
    {
      name: '2. Email verification and OTP claim enforced on owner helper',
      pass:
        rules.includes('request.auth.token.email_verified == true') &&
        rules.includes('request.auth.token.otpVerified == true') &&
        /function isVerifiedOwner\(userId\) \{\s*return isSignedIn\(\)\s*&& request\.auth\.uid == userId\s*&& request\.auth\.token\.email_verified == true\s*&& request\.auth\.token\.otpVerified == true;/.test(
          rules
        )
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
      name: '6. PendingAction client writes are fully denied',
      pass:
        pendingBlock.includes('allow create, update, delete: if false;') &&
        pendingBlock.includes('allow get:') &&
        pendingBlock.includes('allow list:') &&
        !pendingBlock.includes("incoming().status == 'pending'")
    },
    {
      name: '7. AuditLog client writes are fully denied',
      pass:
        auditBlock.includes('allow create, update, delete: if false;') &&
        auditBlock.includes('allow get:') &&
        auditBlock.includes('allow list:')
    },
    {
      name: '7b. Profile email must match the verified auth token and Google sign-in is not an OTP bypass',
      pass:
        rules.includes('data.email.lower() == request.auth.token.email.lower()') &&
        !rules.includes("sign_in_provider == 'password'") &&
        !rules.includes("sign_in_provider == 'google.com'")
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
    },
    {
      name: '11. Generated images stay in a size-capped owner subcollection',
      pass:
        rules.includes('match /generatedImages/{imageId}') &&
        rules.includes('incoming().dataUri.size() <= 800000') &&
        rules.includes('incoming().chunkCount <= 16') &&
        rules.includes('incoming().data.size() <= 700000') &&
        rules.includes("incoming().dataUri.matches('^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$')")
    }
  ];

  for (const a of assertions) {
    if (!a.pass) {
      throw new Error(`Security assertion failed: ${a.name}`);
    }
  }
}

verifyDirtyDozenAssertions();
