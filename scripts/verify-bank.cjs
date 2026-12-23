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
assert.equal(vm.runInContext('validateBank(coa).length', context),89);
assert.equal(coa.filter(q=>q.topic==='单选题'&&q.options.length===4).length,58);
assert.equal(coa.filter(q=>q.topic==='判断题'&&q.options.length===2).length,31);
assert.equal(coa.slice(0,58).map(q=>q.answer[0]).join(''),'ACABCDAABBDCCDDABBBDDABBAACCCADCDBAADCBCBBDBCDBACABDBCBACC');
assert.equal(coa.slice(58).map(q=>q.answer[0]==='A'?'T':'F').join(''),'TFTFTFFTTTTTFFTTTTFFFTTTFFFTFFT');
assert.deepEqual(coa.filter(q=>q.topic==='单选题').map(q=>q.number),Array.from({length:63},(_,i)=>i+1).filter(n=>![16,18,21,22,32].includes(n)));
assert.deepEqual(coa.filter(q=>q.topic==='判断题').map(q=>q.number),Array.from({length:32},(_,i)=>i+1).filter(n=>n!==29));
assert.ok(coa.find(q=>q.topic==='单选题'&&q.number===46).explanation.includes('3576'));
const kept=coa[0].id, dropped=2026122416, next=2026122417;
context.prior={order:[kept,dropped,next],index:2,round:{[kept]:{selected:['A'],correct:true},[dropped]:{selected:['A'],correct:true}},wrong:[dropped],starred:[kept,dropped],randomOrder:[next,dropped,kept]};
const migrated=vm.runInContext('migrateDedupProgress(prior,new Map(coa.map(q=>[q.id,q])))',context);
assert.equal(migrated.index,1);
assert.equal(JSON.stringify(migrated.order),JSON.stringify([kept,next]));
assert.equal(migrated.round[kept].correct,true);
assert.equal(migrated.round[dropped],undefined);
assert.equal(JSON.stringify(migrated.starred),JSON.stringify([kept]));
console.log('PASS: 58 single choice, 31 true/false; source keys, original numbers, errata, surviving progress migration.');
