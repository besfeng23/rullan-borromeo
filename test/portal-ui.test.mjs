import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseIdentity,recipientAccess} from '../preview/portal-ui.js';

test('client release hierarchy preserves approved content and promotes the matter only for generic update titles',()=>{
  const generic=Object.freeze({kind:'update',title:'Attorney update',matterLabel:'Estate of Maria Santos',body:'Please prepare the property schedule.'});
  assert.deepEqual(releaseIdentity(generic,'Attorney update'),{heading:'Estate of Maria Santos',matter:'',marker:'Attorney update'});
  assert.equal(generic.title,'Attorney update');
  assert.equal(generic.body,'Please prepare the property schedule.');
  assert.deepEqual(releaseIdentity({...generic,title:'Prepare the property schedule'},'Attorney update'),{heading:'Prepare the property schedule',matter:'Estate of Maria Santos',marker:'Attorney update'});
  assert.deepEqual(releaseIdentity({...generic,matterLabel:''},'Attorney update'),{heading:'Attorney update',matter:'',marker:'Attorney update'});
  assert.deepEqual(releaseIdentity({...generic,kind:'document'},'Released document'),{heading:'Attorney update',matter:'Estate of Maria Santos',marker:'Released document'});
});

test('the client view is available only for scoped recipient roles and explicit live attorney capability',()=>{
  assert.equal(recipientAccess(undefined),false);
  assert.equal(recipientAccess({scope:'review',role:'review_operator'}),true);
  assert.equal(recipientAccess({scope:'live',role:'client'}),true);
  assert.equal(recipientAccess({scope:'review',role:'client'}),true);
  assert.equal(recipientAccess({role:'client'}),false);
  assert.equal(recipientAccess({scope:'unknown',role:'client'}),false);
  assert.equal(recipientAccess({scope:'live',role:'attorney',client_access:true}),true);
  for(const value of [undefined,false,'true','false',1]){
    assert.equal(recipientAccess({scope:'live',role:'attorney',client_access:value}),false);
  }
  assert.equal(recipientAccess({scope:'review',role:'attorney',client_access:true}),false);
  assert.equal(recipientAccess({scope:'live',role:'review_operator',client_access:true}),false);
});
