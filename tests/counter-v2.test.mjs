import test from 'node:test';
import assert from 'node:assert/strict';
import '../docs/assets/counter-v2.js';
const V=globalThis.CounterV2;
test('Incréments décimaux précis et limites inclusives',()=>{
 const t={step:.1,bipoMin:0,bipoMax:1,bipoType:'count'};
 assert.equal(V.shifted(t,.2,1),.3);assert.equal(V.shifted(t,.1,-1),0);
 assert.equal(V.shifted(t,0,-1),null);assert.equal(V.shifted(t,1,1),null);
 assert.equal(V.shifted(t,null,1),.1);assert.equal(V.shifted(t,1,0),null);
 assert.equal(V.shifted({...t,bipoType:'med'},0,1),null);
});
test('Réordonner conserve tous les identifiants, les places vides et le tableau original',()=>{
 const initial=['a',null,'b','c'];assert.deepEqual(V.reordered(initial,'a','c'),[null,'b','c','a']);
 assert.deepEqual(V.reordered(initial,'c','a'),['c','a',null,'b']);
 assert.deepEqual(initial,['a',null,'b','c']);assert.deepEqual(V.reordered(initial,'absent','b'),initial);
});
test('Chronomètre : reprise après fermeture, pause et conversion des trois unités',()=>{
 const running={elapsedMs:2000,startedAt:10000};assert.equal(V.elapsed(running,13000),5000);
 assert.equal(V.elapsed({elapsedMs:5000,startedAt:null},20000),5000);
 assert.equal(V.elapsed(null,20000),0);assert.equal(V.elapsed(running,9000),2000);
 assert.equal(V.durationValue(90000,'min'),1.5);assert.equal(V.durationValue(90000,'s'),90);
 assert.equal(V.durationValue(5400000,'h'),1.5);assert.equal(V.unitOf({name:'Sommeil (h)'}),'h');
 assert.equal(V.unitOf({name:'Durée',unit:'min'}),'min');assert.equal(V.unitOf({name:'Douleur'}),null);
});
test('Glisser : un cran = un pas, le pas grossit avec la vitesse, limites respectées',()=>{
 const sleep={step:.25,bipoMin:0,bipoMax:24,bipoType:'value'};
 assert.equal(V.swiped(sleep,7.5,1),7.75);assert.equal(V.swiped(sleep,7.5,-1,4),6.5);
 assert.equal(V.swiped(sleep,23.9,1,4),24);assert.equal(V.swiped(sleep,0.1,-1,4),0);
 assert.equal(V.swiped(sleep,null,2),.5);assert.equal(V.swiped(sleep,5,0),null);
 assert.equal(V.swiped({...sleep,bipoType:'med'},0,1),null);
 assert.equal(V.speedFactor(.2),1);assert.equal(V.speedFactor(-.8),2);assert.equal(V.speedFactor(3),4);
});
test('Valeur habituelle : médiane des jours connus, jamais inventée',()=>{
 assert.equal(V.usual([7,null,8,7.5]),7.5);assert.equal(V.usual([6,8]),7);
 assert.equal(V.usual([7,null,undefined]),null);assert.equal(V.usual([]),null);
 assert.deepEqual(V.daysBefore('2026-03-01',2),['2026-02-28','2026-02-27']);
});
test('Déplacer une tuile vers un autre onglet : retirée de l’ancien, première place libre du nouveau',()=>{
 const tiles=[{id:'a',tabId:'q'},{id:'b',tabId:'q'},{id:'c',tabId:'t'}];
 const layouts={q:['a','b'],t:['c',null]};
 assert.deepEqual(V.movedToTab(layouts,tiles,'a','t'),{q:['b'],t:['c','a']});
 assert.deepEqual(V.movedToTab(layouts,tiles,'b','x'),{q:['a'],t:['c',null],x:['b']});
 assert.equal(V.movedToTab(layouts,tiles,'a','q'),null);assert.equal(V.movedToTab(layouts,tiles,'zz','t'),null);
 assert.deepEqual(layouts,{q:['a','b'],t:['c',null]});
});
test('Anneau Activité : objectif, échelle, habitude, prise ; rien à mesurer = pas d’anneau',()=>{
 assert.equal(V.progressOf({goal:8},4),.5);assert.equal(V.progressOf({goal:8},12),1.5);
 assert.equal(V.progressOf({bipoMin:-3,bipoMax:3},0),.5);assert.equal(V.progressOf({bipoMin:0,bipoMax:10},14),1);
 assert.equal(V.progressOf({},6,8),.75);assert.equal(V.progressOf({bipoMin:0,bipoMax:24},7.5,7.5),1);assert.equal(V.progressOf({bipoMin:0,bipoMax:24},6,null),.25);assert.equal(V.progressOf({},6,null),null);
 assert.equal(V.progressOf({bipoType:'med'},1),1);assert.equal(V.progressOf({bipoType:'med'},null),0);
 assert.equal(V.progressOf({goal:8},null),0);
});
test('Multilingue : chaque texte des gestes et de la vue Activité existe dans les 15 langues',async()=>{
 await import('../docs/assets/locales.js');const L=globalThis.CountrLocales;
 const keys=['Activité','OK','Terminer le rangement des tuiles','Confirmer','Gestes','Glisser sur le chiffre pour régler la valeur','Appui long pour ranger les tuiles','Glisser à gauche ou à droite pour changer d’onglet','Proposer la valeur habituelle','Vibrations','Valeur habituelle (médiane des 7 derniers jours renseignés). Glissez sur le chiffre pour partir d’elle.'];
 assert.equal(Object.keys(L).length,15);
 for(const lang of Object.keys(L))for(const k of keys)assert.ok(L[lang][k],lang+' : '+k);
 const src=(await import('node:fs')).readFileSync(new URL('../docs/assets/counter-v2.js',import.meta.url),'utf8');
 for(const k of keys.filter(k=>k!=='Activité'&&k!=='OK'))assert.ok(src.includes(k),'texte absent du code : '+k);
});
