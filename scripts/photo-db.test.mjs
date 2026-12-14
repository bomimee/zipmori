import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';
import { runPhotoCleanup } from '../supabase/functions/photo-cleanup/cleanup.mts';

const place = async (db, household, name) => (await rpc(db,
  'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), household, name, 'ROOM'])).location_id;
const createItem = async (db, household, location, name) => (await rpc(db,
  'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
  [randomUUID(), household, location, name, 'OTHER', []])).item_id;
const begin = (db, request, household, kind, target, type = 'image/jpeg') =>
  rpc(db, 'select public.begin_photo_upload($1, $2, $3, $4, $5) as result', [request, household, kind, target, type]);
const complete = (db, request, household, photo) =>
  rpc(db, 'select public.complete_photo_upload($1, $2, $3) as result', [request, household, photo]);
const remove = (db, request, household, photo) =>
  rpc(db, 'select public.delete_photo($1, $2, $3) as result', [request, household, photo]);
const list = async (db, household, kind, target) =>
  (await db.query('select * from public.list_photos($1, $2, $3)', [household, kind, target])).rows;
// Like the Storage API, the upload reads the new row back, so the SELECT policy must allow it too.
const upload = (db, name) =>
  db.query("insert into storage.objects (bucket_id, name) values ('item-photos', $1) returning name", [name]);
const visibleFiles = async (db) =>
  (await db.query("select name from storage.objects where bucket_id = 'item-photos' order by name")).rows.map((row) => row.name);
const removeFile = (db, name) => db.query("delete from storage.objects where bucket_id = 'item-photos' and name = $1 returning name", [name]);
// Uploads one photo end to end as the current user and returns its receipt.
async function addPhoto(db, household, kind, target, type) {
  const reserved = await begin(db, randomUUID(), household, kind, target, type);
  await upload(db, reserved.object_name);
  await complete(db, randomUUID(), household, reserved.photo_id);
  return reserved;
}

test('a reserved name is the only upload target; READY photos are served to the household only', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '사진 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  const [room, item] = await asUser(db, owner, async () => {
    const location = await place(db, home, '거실');
    return [location, await createItem(db, home, location, '공기청정기')];
  });

  const request = randomUUID();
  const reserved = await asUser(db, member, async () => {
    const receipt = await begin(db, request, home, 'ITEM', item, 'image/png');
    assert.match(receipt.object_name, new RegExp(`^${home}/${receipt.photo_id}[.]png$`));
    assert.deepEqual(await begin(db, request, home, 'ITEM', item, 'image/png'), receipt, 'a retry returns the same reservation');
    await assert.rejects(begin(db, request, home, 'ITEM', item, 'image/jpeg'), code('PT409'));
    // Only the reserved name can be written, and not before the reservation exists.
    await assert.rejects(upload(db, `${home}/${randomUUID()}.png`), code('42501'));
    await assert.rejects(complete(db, randomUUID(), home, receipt.photo_id), code('22023', 'PHOTO_NOT_UPLOADED'));
    assert.deepEqual(await list(db, home, 'ITEM', item), [], 'a reservation is not a photo yet');
    return receipt;
  });
  // Nobody else may fill or finish the member's reservation.
  await asUser(db, owner, async () => {
    await assert.rejects(upload(db, reserved.object_name), code('42501'));
    await assert.rejects(complete(db, randomUUID(), home, reserved.photo_id), code('PT404'));
  });
  await asUser(db, member, async () => {
    await upload(db, reserved.object_name);
    const finish = randomUUID();
    const done = await complete(db, finish, home, reserved.photo_id);
    assert.deepEqual(done, { household_id: home, photo_id: reserved.photo_id, object_name: reserved.object_name });
    assert.deepEqual(await complete(db, finish, home, reserved.photo_id), done);
  });
  await asUser(db, owner, async () => {
    const [photo] = await list(db, home, 'ITEM', item);
    assert.deepEqual([photo.id, photo.content_type, photo.created_by], [reserved.photo_id, 'image/png', member]);
    assert.deepEqual(await visibleFiles(db), [reserved.object_name]);
    // Stored files are never overwritten, and a live photo's file is never removed directly.
    const renamed = await db.query("update storage.objects set name = name || 'x' where bucket_id = 'item-photos'");
    assert.equal(renamed.affectedRows, 0);
    assert.deepEqual((await removeFile(db, reserved.object_name)).rows, []);
    assert.deepEqual(await visibleFiles(db), [reserved.object_name]);
  });

  await asUser(db, outsider, async () => {
    assert.deepEqual(await visibleFiles(db), []);
    assert.deepEqual((await db.query('select id from public.photos')).rows, []);
    await assert.rejects(list(db, home, 'ITEM', item), code('42501'));
    await assert.rejects(begin(db, randomUUID(), home, 'ITEM', item), code('42501'));
    await assert.rejects(begin(db, randomUUID(), other, 'ITEM', item), code('PT404', 'TARGET_NOT_FOUND'));
    await assert.rejects(begin(db, randomUUID(), other, 'LOCATION', room), code('PT404', 'TARGET_NOT_FOUND'));
    await assert.rejects(upload(db, reserved.object_name), code('42501'));
  });
  await asUser(db, null, async () => {
    await assert.rejects(begin(db, randomUUID(), home, 'ITEM', item), code('42501'));
    await assert.rejects(db.query('select * from public.photos'), code('42501'));
    assert.deepEqual(await visibleFiles(db), []);
  });
  await asUser(db, member, async () => {
    for (const [kind, type] of [['BOX', 'image/jpeg'], ['ITEM', 'image/gif'], ['ITEM', null]]) {
      await assert.rejects(begin(db, randomUUID(), home, kind, item, type), code('22023', 'VALIDATION_ERROR'));
    }
    await assert.rejects(db.query("insert into public.photos (household_id, item_id, object_name, content_type) values ($1, $2, 'x', 'image/jpeg')", [home, item]), code('42501'));
  });

  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  await asUser(db, member, async () => {
    assert.deepEqual(await visibleFiles(db), []);
    await assert.rejects(begin(db, randomUUID(), home, 'ITEM', item), code('42501'));
    await assert.rejects(remove(db, randomUUID(), home, reserved.photo_id), code('42501'));
  });
});

test('an item or a location holds at most 5 live photos; abandoned reservations free their slot', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '제한 가족'));
  const { room, pending } = await asUser(db, owner, async () => {
    const location = await place(db, home, '창고');
    for (let i = 0; i < 4; i += 1) await addPhoto(db, home, 'LOCATION', location);
    const reserved = await begin(db, randomUUID(), home, 'LOCATION', location, 'image/webp');
    assert.match(reserved.object_name, /[.]webp$/);
    await assert.rejects(begin(db, randomUUID(), home, 'LOCATION', location), code('22023', 'PHOTO_LIMIT'));
    // An item has its own five slots.
    const item = await createItem(db, home, location, '상자');
    await addPhoto(db, home, 'ITEM', item);
    assert.equal((await list(db, home, 'ITEM', item)).length, 1);
    return { room: location, pending: reserved };
  });
  // The reservation was left unfinished for over an hour.
  await db.query("update public.photos set created_at = now() - interval '2 hours' where id = $1", [pending.photo_id]);
  await asUser(db, owner, async () => {
    const fresh = await begin(db, randomUUID(), home, 'LOCATION', room);
    assert.notEqual(fresh.photo_id, pending.photo_id);
    await assert.rejects(begin(db, randomUUID(), home, 'LOCATION', room), code('22023', 'PHOTO_LIMIT'));
    await assert.rejects(upload(db, pending.object_name), code('42501'), 'an expired reservation no longer accepts its file');
  });
});

test('deleted photos and deleted items or locations release their files for removal and clean-up', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '정리 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { room, item, first, second, stalled, kept } = await asUser(db, owner, async () => {
    const location = await place(db, home, '거실');
    const thing = await createItem(db, home, location, '전기 포트');
    return {
      room: location, item: thing,
      first: await addPhoto(db, home, 'ITEM', thing), second: await addPhoto(db, home, 'ITEM', thing),
      stalled: await begin(db, randomUUID(), home, 'LOCATION', location),
      kept: await addPhoto(db, home, 'LOCATION', location),
    };
  });

  await asUser(db, member, async () => {
    // Members delete each other's photos, but not someone else's unfinished reservation.
    await assert.rejects(remove(db, randomUUID(), home, stalled.photo_id), code('PT404'));
    const request = randomUUID();
    const deleted = await remove(db, request, home, first.photo_id);
    assert.deepEqual(deleted, { household_id: home, photo_id: first.photo_id, object_name: first.object_name, deleted: true });
    assert.deepEqual(await remove(db, request, home, first.photo_id), deleted);
    await assert.rejects(remove(db, randomUUID(), home, first.photo_id), code('PT404'));
    assert.deepEqual((await list(db, home, 'ITEM', item)).map((row) => row.id), [second.photo_id]);
    assert.deepEqual((await removeFile(db, first.object_name)).rows, [{ name: first.object_name }]);
  });
  // The one who reserved can cancel and remove a failed upload.
  await asUser(db, owner, async () => {
    await upload(db, stalled.object_name);
    assert.deepEqual((await removeFile(db, stalled.object_name)).rows, [{ name: stalled.object_name }]);
    await remove(db, randomUUID(), home, stalled.photo_id);

    // Deleting the item retires its photos; their files become removable.
    const [current] = (await db.query('select version from public.items where id = $1', [item])).rows;
    await rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [randomUUID(), home, item, current.version]);
    await assert.rejects(list(db, home, 'ITEM', item), code('PT404', 'TARGET_NOT_FOUND'));
    await assert.rejects(begin(db, randomUUID(), home, 'ITEM', item), code('PT404', 'TARGET_NOT_FOUND'));
    assert.deepEqual(await visibleFiles(db), [kept.object_name, second.object_name].sort());
  });
  await asUser(db, guest, async () => {
    assert.deepEqual((await removeFile(db, second.object_name)).rows, [{ name: second.object_name }]);
  });

  // Files of photos that were never removed are left to the clean-up job.
  const orphan = `${home}/${randomUUID()}.jpg`;
  await upload(db, orphan);
  const abandoned = await asUser(db, owner, () => begin(db, randomUUID(), home, 'LOCATION', room));
  await db.query("update public.photos set created_at = now() - interval '2 days' where id = $1", [abandoned.photo_id]);
  await asUser(db, owner, async () => {
    await assert.rejects(db.query('select * from public.photo_cleanup_candidates(10)'), code('42501'));
    await assert.rejects(db.query('select public.mark_photo_objects_purged($1)', [[orphan]]), code('42501'));
  });
  await db.exec('set role service_role');
  try {
    const candidates = (await db.query('select object_name from public.photo_cleanup_candidates(10)')).rows.map((row) => row.object_name);
    assert.deepEqual(candidates, [abandoned.object_name, first.object_name, orphan, second.object_name, stalled.object_name].sort());
    const { rows: [{ purged }] } = await db.query('select public.mark_photo_objects_purged($1) as purged',
      [[first.object_name, second.object_name, stalled.object_name, abandoned.object_name, kept.object_name]]);
    assert.equal(purged, 4, 'a live photo is never marked as purged');
    assert.deepEqual((await db.query('select object_name from public.photo_cleanup_candidates(10)')).rows.map((row) => row.object_name), [orphan]);
  } finally {
    await db.exec('reset role');
  }
  await asUser(db, member, async () => {
    assert.deepEqual((await list(db, home, 'LOCATION', room)).map((row) => row.id), [kept.photo_id]);
    // Deleting the location (now empty) retires its photos too.
    const [current] = (await db.query('select version from public.locations where id = $1', [room])).rows;
    await rpc(db, 'select public.delete_location($1, $2, $3, $4) as result', [randomUUID(), home, room, current.version]);
    assert.deepEqual((await removeFile(db, kept.object_name)).rows, [{ name: kept.object_name }]);
  });
});

test('a failed receipt write rolls back photo reservations, completion and deletion', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '롤백 가족'));
  const [item, ready, pending] = await asUser(db, owner, async () => {
    const thing = await createItem(db, home, await place(db, home, '방'), '가방');
    const photo = await addPhoto(db, home, 'ITEM', thing);
    const reserved = await begin(db, randomUUID(), home, 'ITEM', thing);
    await upload(db, reserved.object_name);
    return [thing, photo, reserved];
  });
  await db.exec(`create function public.test_fail_photo_receipt() returns trigger language plpgsql as $$
    begin if new.command like '%photo%' then raise exception 'fixture failure'; end if; return new; end;
  $$;
  create trigger test_fail_photo_receipt before insert on zipmori_private.commands
    for each row execute function public.test_fail_photo_receipt();`);
  await asUser(db, owner, async () => {
    await assert.rejects(begin(db, randomUUID(), home, 'ITEM', item), code('P0001'));
    await assert.rejects(complete(db, randomUUID(), home, pending.photo_id), code('P0001'));
    await assert.rejects(remove(db, randomUUID(), home, ready.photo_id), code('P0001'));
  });
  const rows = (await db.query('select id, status, deleted_at from public.photos order by created_at, id')).rows;
  assert.deepEqual(rows.map((row) => [row.id, row.status, row.deleted_at]).sort(),
    [[ready.photo_id, 'READY', null], [pending.photo_id, 'PENDING', null]].sort());
});

// The clean-up job's client: RPCs run as the service role; Storage removes files as its own admin.
function serviceClient(db, calls = []) {
  return {
    async rpc(name, args) {
      calls.push(name);
      await db.exec('set role service_role');
      try {
        if (name === 'photo_cleanup_candidates') {
          return { data: (await db.query('select object_name from public.photo_cleanup_candidates($1)', [args.max_rows])).rows, error: null };
        }
        return { data: (await db.query('select public.mark_photo_objects_purged($1) as purged', [args.names])).rows[0].purged, error: null };
      } catch (error) {
        return { data: null, error: { message: error.message } };
      } finally {
        await db.exec('reset role');
      }
    },
    storage: {
      from: (bucket) => ({
        async remove(paths) {
          calls.push('remove');
          await db.query('delete from storage.objects where bucket_id = $1 and name = any($2)', [bucket, paths]);
          return { data: [], error: null };
        },
      }),
    },
  };
}

test('the clean-up job removes released files in batches and never touches live photos', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '청소 가족'));
  const { item, kept, fresh } = await asUser(db, owner, async () => {
    const room = await place(db, home, '다용도실');
    const thing = await createItem(db, home, room, '청소기');
    const photos = [];
    for (let i = 0; i < 3; i += 1) photos.push(await addPhoto(db, home, 'ITEM', thing));
    // The app deleted this photo but could not remove its file.
    await remove(db, randomUUID(), home, photos[0].photo_id);
    const abandoned = await begin(db, randomUUID(), home, 'LOCATION', room);
    await upload(db, abandoned.object_name);
    return { item: thing, kept: await addPhoto(db, home, 'LOCATION', room), fresh: await begin(db, randomUUID(), home, 'LOCATION', room), abandoned };
  });
  await db.query("update public.photos set created_at = now() - interval '2 days' where status = 'PENDING' and id <> $1", [fresh.photo_id]);
  await upload(db, `${home}/${randomUUID()}.jpg`);
  await asUser(db, owner, async () => {
    const [current] = (await db.query('select version from public.items where id = $1', [item])).rows;
    await rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [randomUUID(), home, item, current.version]);
  });
  const files = async () => (await db.query("select name from storage.objects where bucket_id = 'item-photos' order by name")).rows.map((row) => row.name);
  assert.equal((await files()).length, 6, 'three item photos, the abandoned upload, the live photo and an orphan file');

  const first = await runPhotoCleanup(serviceClient(db), { batchSize: 2, maxBatches: 2 });
  assert.deepEqual([first.removed, first.batches, first.complete], [4, 2, false]);
  const second = await runPhotoCleanup(serviceClient(db), { batchSize: 2, maxBatches: 2 });
  assert.deepEqual([second.removed, second.batches, second.complete], [1, 1, true]);
  assert.equal(first.purged + second.purged, 4, 'every released photo row is marked; the orphan had none');
  assert.deepEqual(await files(), [kept.object_name]);
  assert.deepEqual(await runPhotoCleanup(serviceClient(db)), { removed: 0, purged: 0, batches: 0, complete: true });
  const { rows } = await db.query('select id from public.photos where purged_at is null order by id');
  assert.deepEqual(rows.map((row) => row.id), [kept.photo_id, fresh.photo_id].sort(), 'a fresh reservation is left alone');

  // A failed removal stops the job before any row is marked, so the files stay listed.
  await db.query("update public.photos set deleted_at = now() where id = $1", [kept.photo_id]);
  const calls = [];
  const failing = serviceClient(db, calls);
  failing.storage.from = () => ({ remove: async () => ({ data: null, error: { message: 'storage down' } }) });
  await assert.rejects(runPhotoCleanup(failing), /storage remove: storage down/);
  assert.deepEqual(calls, ['photo_cleanup_candidates']);
  assert.deepEqual((await db.query('select object_name from public.photos where purged_at is null and deleted_at is not null')).rows,
    [{ object_name: kept.object_name }]);
  const broken = { rpc: async () => ({ data: null, error: { message: 'no access' } }), storage: failing.storage };
  await assert.rejects(runPhotoCleanup(broken), /photo_cleanup_candidates: no access/);
});
