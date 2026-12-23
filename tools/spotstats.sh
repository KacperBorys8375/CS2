#!/bin/sh
# Równoległe statystyki spotów: sh tools/spotstats.sh
(for s in 21,22 23,24 25,26 27,28 29,30 31,32; do npx tsx tools/spotstats.ts $s & done; wait) | node -e "
const L=require('fs').readFileSync(0,'utf8').trim().split('\n').map(JSON.parse);const S={},F={T:0,CT:0},B={};
for(const l of L){F.T+=l.first.T;F.CT+=l.first.CT;for(const k in l.by)B[k]=(B[k]||0)+l.by[k];for(const k in l.stats){(S[k]??=[0,0])[0]+=l.stats[k][0];S[k][1]+=l.stats[k][1];}}
console.log('pierwszy frag',F,B);console.log(Object.entries(S).sort((a,b)=>b[1][1]-a[1][1]).slice(0,34).map(([k,v])=>k.padEnd(28)+v[0]+' / '+v[1]+'  '+(v[0]/Math.max(1,v[1])).toFixed(2)).join('\n'))"
