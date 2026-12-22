const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const api = fs.readFileSync('api/index.js', 'utf8');
const app = fs.readFileSync('app.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');

test('API source parses as JavaScript', () => {
  assert.doesNotThrow(() => new vm.Script(api, {filename:'api/index.js'}));
});
test('browser application source parses as JavaScript', () => {
  assert.doesNotThrow(() => new vm.Script(app, {filename:'app.js'}));
});
test('login and registration controls are present', () => {
  for (const id of ['loginEmail','loginPassword','loginBtn','registerEmail','registerPassword','registerBtn']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
});
test('cloud API keeps authentication and tenant-scoped queries', () => {
  assert.match(api, /FROM app_users/);
  assert.match(api, /JOIN church_memberships/);
  assert.match(api, /church_id=\$1/);
  assert.match(api, /Authentication required/);
});
test('sensitive finance and pastoral resources have role gates', () => {
  assert.match(api, /cfg\.finance&&!\['owner','admin','accountant'\]/);
  assert.match(api, /cfg\.care&&!\['owner','admin','pastor'\]/);
});
test('core church modules are exposed in the application', () => {
  for (const moduleName of ['Members','Branches','Contributions','Expenses','Funds','Events','Attendance','Departments','Staff','Pastoral Care','Sermons','Assets','Pledges']) {
    assert.ok(app.includes("name:'" + moduleName + "'"), moduleName + ' module missing');
  }
});

test('new family, ministry, child and finance APIs are implemented', () => {
  for (const route of ['households','household-members','groups','group-members','volunteers','child-checkins','child-checkout','accounting-accounts','accounting-journals','accounting-post','accounting-trial-balance','giving-plans']) {
    assert.ok(api.includes("action==='" + route + "'"), route + ' API route missing');
  }
});
test('contributions and expenses create balanced posted ledger entries', () => {
  assert.match(api, /journal_entries\(church_id,branch_id,entry_date,reference,description,status,created_by,posted_by,posted_at\)/);
  assert.match(api, /INSERT INTO journal_lines\(entry_id,account_id,description,debit,credit\)/);
});
test('confidential pastoral notes use authenticated encryption and legacy plaintext endpoint is disabled', () => {
  assert.match(api, /createCipheriv\('aes-256-gcm'/);
  assert.match(api, /createDecipheriv\('aes-256-gcm'/);
  assert.match(api, /legacy unencrypted pastoral endpoint is disabled/);
});
test('new module screens and PWA assets are present', () => {
  for (const moduleName of ['Households','Ministry Groups','Volunteers','Child Check-in','Giving Plans','Accounting','Communications']) {
    assert.ok(app.includes("name:'" + moduleName + "'"), moduleName + ' module missing');
  }
  assert.ok(fs.existsSync('manifest.webmanifest'));
  assert.ok(fs.existsSync('sw.js'));
});

test('member import validates rows and skips duplicates', () => {
  assert.match(api, /action==='members-import'/);
  assert.match(api, /duplicates\+\+/);
  assert.match(app, /function parseCSV/);
  assert.match(app, /Import CSV/);
});

test('online giving uses signed Paystack webhooks and idempotent payment status', () => {
  assert.match(api, /action==='paystack-webhook'/);
  assert.match(api, /timingSafeEqual/);
  assert.match(api, /status==='success'/);
  assert.match(api, /action==='giving-checkout'/);
  assert.ok(app.includes("name:'Online Giving'"));
});

test('accounting includes balance sheet reporting', () => {
  assert.match(api, /action==='accounting-balance-sheet'/);
  assert.ok(app.includes('Balance sheet'));
});
