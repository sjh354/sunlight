import { test } from 'node:test';
import assert from 'node:assert/strict';
import { protectText,restoreText,shouldTranslate } from '../shared/layout.js';

test('mathematics and citation placeholders must survive a translation',()=>{
 const {text,values}=protectText('See [12, 14] at 3.14% and $x^2$ in the study.');
 assert.equal(restoreText(`번역 ${text}`,values),'번역 See [12, 14] at 3.14% and $x^2$ in the study.');
 assert.throws(()=>restoreText(text.replace('⟦P0⟧',''),values));
 assert.throws(()=>restoreText(text+' ⟦P0⟧',values));
 assert.equal(shouldTranslate('E = mc²'),false);
 assert.equal(shouldTranslate('The research method improves accuracy.'),true);
});

test('an unclosed bracket of digits does not stall citation protection',()=>{
 // The previous nested pattern needed about two seconds for 28 digits and doubled per digit.
 const input=`abc [${'1'.repeat(28)}x`,started=Date.now();
 assert.equal(protectText(input).text,input);
 assert.ok(Date.now()-started<500);
});
