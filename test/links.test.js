import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeLink,parseLinks} from '../server/db/link-routes.js';

test('links follow the web capture address rule and pasted lines keep only their first address',()=>{
 assert.equal(normalizeLink('https://a.com/post?utm_source=x&id=2#top'),'https://a.com/post?id=2');
 assert.equal(normalizeLink('ftp://a.com/x'),null);assert.equal(normalizeLink('https://user:pw@a.com/'),null);assert.equal(normalizeLink('https://a.com/'+'x'.repeat(2000)),null);
 const parsed=parseLinks(['https://a.com/post, 나중에 볼 글','','그냥 메모','(https://en.wikipedia.org/wiki/Foo_(bar)).','https://a.com/post#again','see https://b.dev/notes?utm_medium=mail'].join('\n'));
 assert.deepEqual(parsed,{lines:5,links:['https://a.com/post','https://en.wikipedia.org/wiki/Foo_(bar)','https://b.dev/notes'],noUrl:1});
});
