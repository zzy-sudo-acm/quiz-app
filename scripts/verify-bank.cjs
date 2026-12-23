const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const context = vm.createContext({document: {}, console});
vm.runInContext(source.slice(0, source.lastIndexOf('\ndocument.querySelectorAll("[data-mode]")')), context);
const bank = JSON.parse(fs.readFileSync(path.join(root, 'questions.json'), 'utf8'));
context.bank = bank;
assert.equal(vm.runInContext('validateBank(bank).length', context), 104);
assert.equal(bank.filter(q=>q.type==='multiple').length, 19);
assert.equal(new Set(bank.map(q=>q.id)).size, 104);
for(const q of bank){
  assert.ok(q.source && q.page && q.year && q.explanation && q.answerSource);
  assert.equal(q.options.length,4);
  assert.ok(!q.options.some(o=>/阅卷人|适用专业|论述题|材料分析题/.test(o.text)));
}
for (const expression of [
  'validateBank([])',
  'validateBank([bank[0],bank[0]])',
  'validateBank([{...bank[0],answer:["Z"]}])',
  'validateBank([{...bank[0],type:"multiple"}])',
  'validateBank([{...bank[0],question:""}])',
  'validateBank([{...bank[0],options:[bank[0].options[0],bank[0].options[0]]}])'
]) assert.throws(()=>vm.runInContext(expression,context));
assert.equal(vm.runInContext('equalAnswers(["B","A"],["A","B"])',context),true);
assert.equal(vm.runInContext('equalAnswers(["A"],["A","B"])',context),false);
assert.equal(vm.runInContext('new Set(shuffle(bank.map(q=>q.id))).size',context),104);
assert.equal(vm.runInContext('fingerprint(bank)===fingerprint(validateBank(bank))',context),true);
const cloud = JSON.parse(fs.readFileSync(path.join(root, 'cloud-questions.json'), 'utf8'));
context.cloud = cloud;
assert.equal(vm.runInContext('validateBank(cloud).length', context), 91);
const corrected = cloud.find(q => q.id === 6);
assert.deepEqual(corrected.answer, ['A']);
assert.ok(cloud.every(q => q.answer.length > 0));
assert.equal(vm.runInContext('validateBank([{...cloud[5], answer: [], answerStatus: "ungraded"}])[0].answer.length', context), 0);
assert.throws(() => vm.runInContext('validateBank([{...cloud[5], answer: []}])', context));
assert.throws(() => vm.runInContext('validateBank([{...cloud[5], answerStatus: "ungraded"}])', context));

console.log('PASS: 104 Mayuan questions, 91 cloud questions, corrected question 6, ungraded schema and grading checks.');
for (const [file, count] of [['network-questions.json', 39], ['network-mock.json', 45]]) {
  context.network = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const items = vm.runInContext('validateBank(network)', context);
  assert.equal(items.length, count);
  assert.ok(items.every(q => q.explanation && q.answerSource && q.topic && q.answer.length));
  if (file === 'network-questions.json') {
    assert.equal(items.filter(q => q.type === 'multiple').length, 16);
    continue;
  }
  for (const letter of 'ABC') {
    const paper = items.filter(q => q.topic.startsWith(letter));
    assert.equal(paper.length, 15);
    assert.ok(paper.every((q, i) => q.number === i + 1 && q.type === (i < 10 ? 'single' : 'multiple')));
  }
}
console.log('PASS: 39 network homework questions and 3 mock papers of 10 single + 5 multiple.');

const coa = JSON.parse(fs.readFileSync(path.join(root, 'coa-questions.json'), 'utf8'));
context.coa = coa;
assert.equal(vm.runInContext('validateBank(coa).length', context),95);
assert.equal(coa.filter(q=>q.topic==='单选题'&&q.options.length===4).length,63);
assert.equal(coa.filter(q=>q.topic==='判断题'&&q.options.length===2).length,32);
assert.equal(coa.slice(0,63).map(q=>q.answer[0]).join(''),'ACABCDAABBDCCDDAABBBBABDDABBAACBCCADCDBAADCBCBBDBCDBACABDBCBACC');
assert.equal(coa.slice(63).map(q=>q.answer[0]==='A'?'T':'F').join(''),'TFTFTFFTTTTTFFTTTTFFFTTTFFFTFFFT');
assert.ok(coa.every((q,i)=>q.number===(i<63?i+1:i-62)));
assert.ok(coa[45].explanation.includes('3576'));
console.log('PASS: 63 single choice and 32 true/false questions; source keys, numbering and errata.');
