import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';

/** Monotonic account/device eligibility generation digest. Only identities
 * already registered for the private-device pilot get a generation row. No
 * membership locks or global auth scan; ordinary auth writes touch at most
 * the affected rider's row. Missing generation is fail closed, never zero.
 */
export async function privateMlsEligibilityDigest(client:Pick<PoolClient,'query'>,members:readonly {riderId:string}[]):Promise<Buffer|null>{
  const ids=[...new Set(members.map(m=>m.riderId))].sort();
  if(!ids.length||ids.length>20)return null;
  const {rows}=await client.query<{rider_id:string;generation:string}>(
    'SELECT rider_id,generation::text FROM private_mls_access_generations WHERE rider_id=ANY($1::text[])',[ids]);
  const map=new Map(rows.map(r=>[r.rider_id,r.generation]));
  if(map.size!==ids.length||ids.some(id=>!map.has(id)))return null;
  return createHash('sha256').update(JSON.stringify(['rider-comms:private-mls-eligibility-generation:v1',
    ids.map(id=>[id,map.get(id)!])]),'utf8').digest();
}
