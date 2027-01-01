-- Disposable CI seed only: not valid signatures, never sent to real clients.
INSERT INTO users (id,username,password_hash) VALUES
 ('backup-challenge-a','backup-challenge-a','fixture-only'),
 ('backup-challenge-b','backup-challenge-b','fixture-only');
INSERT INTO account_sessions(id,token_hash,user_id,expires_at) VALUES
 (gen_random_uuid(),'fixture-backup-a','backup-challenge-a',now()+interval '10 minutes'),
 (gen_random_uuid(),'fixture-backup-b','backup-challenge-b',now()+interval '10 minutes');
INSERT INTO private_device_identities(id,rider_id,public_key) VALUES
 ('10000000-0000-4000-8000-000000000001','backup-challenge-a',decode(repeat('a1',32),'hex')),
 ('10000000-0000-4000-8000-000000000002','backup-challenge-b',decode(repeat('a2',32),'hex'));
INSERT INTO private_mls_group_ids(digest) VALUES (decode(repeat('b1',32),'hex'));
INSERT INTO issued_v2_rider_id_digests(digest) VALUES (decode(repeat('b0',32),'hex'));
INSERT INTO private_key_package_digests(digest,forget_at) VALUES (decode(repeat('b2',32),'hex'),now()+interval '1 day');
INSERT INTO private_mls_groups(group_id,scope_key,friend_low,friend_high,creator_device_id,epoch,application_revision,epoch_application_revision,roster_digest,roster_count)
 VALUES (decode(repeat('b3',16),'hex'),'friend:backup-challenge-a:backup-challenge-b','backup-challenge-a','backup-challenge-b','10000000-0000-4000-8000-000000000001',1,0,0,decode(repeat('b4',32),'hex'),2);
INSERT INTO private_mls_epoch_plans(id,group_id,base_epoch,application_revision,operation,sponsor_device_id,sponsor_session_hash,target_device_id,next_digest,next_count,eligible_digest,eligibility_generation_digest,expires_at)
 VALUES ('10000000-0000-4000-8000-000000000003',decode(repeat('b3',16),'hex'),1,0,'rekey','10000000-0000-4000-8000-000000000001','fixture-backup-a',NULL,decode(repeat('b4',32),'hex'),2,decode(repeat('b5',32),'hex'),decode(repeat('b6',32),'hex'),now()+interval '10 minutes');
INSERT INTO private_mls_candidates(id,plan_id,group_id,base_epoch,application_revision,sponsor_device_id,sponsor_session_hash,envelope,digest,submit_challenge_id,submit_nonce,submit_signature,commit_payload,required_count,required_digest,expires_at)
 VALUES ('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000003',decode(repeat('b3',16),'hex'),1,0,'10000000-0000-4000-8000-000000000001','fixture-backup-a','{}',decode(repeat('c1',32),'hex'),gen_random_uuid(),repeat('A',43),decode(repeat('c2',64),'hex'),decode('aa','hex'),1,decode(repeat('c3',32),'hex'),now()+interval '10 minutes');
INSERT INTO private_mls_accepted_transitions(id,group_id,base_epoch,next_epoch,application_revision,generation_digest,sponsor_device_id,envelope,candidate_digest,submit_challenge_id,submit_nonce,submit_signature,promote_challenge_id,promote_nonce,promote_signature,ack_digest,commit_payload,base_count,next_count,required_count,promoted_at,expires_at)
 VALUES ('10000000-0000-4000-8000-000000000005',decode(repeat('b3',16),'hex'),0,1,0,decode(repeat('b6',32),'hex'),'10000000-0000-4000-8000-000000000001','{}',decode(repeat('d1',32),'hex'),gen_random_uuid(),repeat('A',43),decode(repeat('d2',64),'hex'),gen_random_uuid(),repeat('B',43),decode(repeat('d3',64),'hex'),decode(repeat('d4',32),'hex'),decode('bb','hex'),1,2,1,now(),now()+interval '10 minutes');
INSERT INTO private_mls_accepted_recipients(transition_id,device_id,role,payload_digest)
 VALUES ('10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','sponsor',decode(repeat('e1',32),'hex'));
INSERT INTO private_mls_accepted_rosters(transition_id,side,device_id,public_key)
 VALUES ('10000000-0000-4000-8000-000000000005','base','10000000-0000-4000-8000-000000000001',decode(repeat('a1',32),'hex'));
INSERT INTO private_mls_accepted_acks(transition_id,device_id,role,challenge_id,nonce,signature)
 VALUES ('10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000002','commit',gen_random_uuid(),repeat('B',43),decode(repeat('d5',64),'hex'));

INSERT INTO private_device_challenges(rider_id,session_hash,challenge,expires_at)
 VALUES ('backup-challenge-a','fixture-backup-a',repeat('A',43),now()+interval '1 minute');
INSERT INTO private_device_directory_challenges(rider_id,session_hash,device_id,kind,target_id,id,nonce,expires_at)
 VALUES ('backup-challenge-a','fixture-backup-a','10000000-0000-4000-8000-000000000001','friend','backup-challenge-b',gen_random_uuid(),repeat('A',43),now()+interval '1 minute');
INSERT INTO private_key_package_challenges(rider_id,session_hash,publisher_device_id,claimant_device_id,id,nonce,scope,expires_at,plan_id,application_revision)
 VALUES ('backup-challenge-a','fixture-backup-a','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',gen_random_uuid(),repeat('A',43),'{}',now()+interval '1 minute','10000000-0000-4000-8000-000000000003',0);
INSERT INTO private_mls_group_challenges(rider_id,session_hash,device_id,friend_low,friend_high,id,nonce,request,base_digest,next_digest,eligible_digest,application_revision,expires_at,eligibility_generation_digest)
 VALUES ('backup-challenge-a','fixture-backup-a','10000000-0000-4000-8000-000000000001','backup-challenge-a','backup-challenge-b',gen_random_uuid(),repeat('A',43),'{}',decode(repeat('b4',32),'hex'),decode(repeat('b4',32),'hex'),decode(repeat('b5',32),'hex'),0,now()+interval '1 minute',decode(repeat('b6',32),'hex'));
INSERT INTO private_mls_candidate_challenges(id,plan_id,candidate_id,candidate_digest,purpose,rider_id,device_id,session_hash,nonce,expires_at)
 VALUES (gen_random_uuid(),'10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004',decode(repeat('c1',32),'hex'),'submit','backup-challenge-a','10000000-0000-4000-8000-000000000001','fixture-backup-a',repeat('A',43),now()+interval '1 minute');
INSERT INTO private_mls_promotion_challenges(candidate_id,id,rider_id,device_id,session_hash,ack_digest,nonce,expires_at)
 VALUES ('10000000-0000-4000-8000-000000000004',gen_random_uuid(),'backup-challenge-a','10000000-0000-4000-8000-000000000001','fixture-backup-a',decode(repeat('d4',32),'hex'),repeat('A',43),now()+interval '1 minute');
INSERT INTO private_mls_receipt_challenges(transition_id,device_id,role,id,rider_id,session_hash,nonce,expires_at)
 VALUES ('10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','sponsor',gen_random_uuid(),'backup-challenge-a','fixture-backup-a',repeat('A',43),now()+interval '1 minute');
INSERT INTO private_native_open_challenges(device_id,rider_id,session_hash,id,nonce,generation,access_generation,challenge,expires_at)
 VALUES ('10000000-0000-4000-8000-000000000001','backup-challenge-a','fixture-backup-a',gen_random_uuid(),repeat('A',43),1,0,repeat('A',43),now()+interval '1 minute');
INSERT INTO private_committed_scope_challenges(device_id,transition_id,rider_id,session_hash,id,binding_digest,challenge,expires_at)
 VALUES ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000005','backup-challenge-a','fixture-backup-a',gen_random_uuid(),decode(repeat('f1',32),'hex'),repeat('A',43),now()+interval '1 minute');
