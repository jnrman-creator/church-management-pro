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
  assert.match(api, /WHERE \${p}church_id=\$1/);
  assert.match(api, /Authentication required/);
});
test('sensitive finance and pastoral resources have role gates', () => {
  assert.match(api, /cfg\.finance&&!\\['owner','admin','accountant'\\]/);
  assert.match(api, /cfg\.care&&!\\['owner','admin','pastor'\\]/);
});
test('core church modules are exposed in the application', () => {
  for (const moduleName of ['Members','Branches','Contributions','Expenses','Funds','Events','Attendance','Departments','Staff','Pastoral Care','Sermons','Assets','Pledges']) {
    assert.ok(app.includes("name:'" + moduleName + "'"), moduleName + ' module missing');
  }
});