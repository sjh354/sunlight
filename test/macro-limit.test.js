import {test} from 'node:test';
import assert from 'node:assert/strict';
import {expandLatexMacros} from '../server/latex.js';

test('recursive macros cannot expand beyond the size limit',()=>{
 const input='\\newcommand{\\foo}{'+('\\foo'.repeat(75))+'}\n\\begin{document}'+('\\foo '.repeat(100));
 assert.ok(expandLatexMacros(input).text.length<=1000000+input.length);
});
