import {
  DEVICE_STATUS_PATH,
  STATUS_INTERVAL_MS,
  buildDeviceStatus,
  toAppMode,
  toCharging,
} from '../deviceStatus';

const base = {
  machineCode: '8012',
  project: { project_id: 375, activity_id: 205, name: '[ทดสอบ] กิจกรรม 1', seq_no: 1 },
  appModeSetting: 'false',
  snapshot: { projects_stored: 4, projects_active_now: 1, pending_checkins: 2, rejected_checkins: 1, pending_points: 30 },
  registersCount: 11,
  batteryLevel: 0.79,
  batteryState: 2,
  appVersion: '2.3.0',
  runtimeVersion: '2.3.0',
  updateId: 'b8967404-cc3e-48f6-a2f7-0e79165ba7c9',
  deviceModel: 'SUNMI V3',
  nowMs: new Date(2026, 11, 21, 10, 11, 43).getTime(),
};

describe('buildDeviceStatus — body ของ POST /lpr/device-status (mbus_backend DeviceStatusController)', () => {
  test('ส่งไปที่ /lpr/device-status ทุก 1 นาที (หน้าเว็บถือว่าเงียบเกิน 3 นาที = หาย)', () => {
    expect(DEVICE_STATUS_PATH).toBe('/lpr/device-status');
    expect(STATUS_INTERVAL_MS).toBe(60_000);
  });

  test('ครบทุกช่อง ชื่อฟิลด์ตรงกับ server ; comp_id เป็นตัวเลข ; เวลาเครื่องเป็นเวลาท้องถิ่น', () => {
    expect(buildDeviceStatus(base)).toEqual({
      comp_id: 8012,
      project_id: 375,
      activity_id: 205,
      project_name: '[ทดสอบ] กิจกรรม 1',
      seq_no: 1,
      app_mode: 'activity',
      projects_stored: 4,
      projects_active_now: 1,
      registers_count: 11,
      pending_checkins: 2,
      rejected_checkins: 1,
      pending_points: 30,
      battery: 79,
      charging: true,
      app_version: '2.3.0',
      runtime_version: '2.3.0',
      update_id: 'b8967404-cc3e-48f6-a2f7-0e79165ba7c9',
      device_model: 'SUNMI V3',
      device_time: '2026-12-21 10:11:43',
    });
  });

  test('ไม่มีกิจกรรม → ยังส่ง (กรณีที่อยากเห็นที่สุด) โดยกิจกรรมเป็น null', () => {
    const b = buildDeviceStatus({ ...base, project: null, registersCount: null });
    expect(b).not.toBeNull();
    expect([b.project_id, b.activity_id, b.project_name, b.seq_no, b.registers_count]).toEqual([null, null, null, null, null]);
    expect(b.comp_id).toBe(8012);
  });

  test('seq_no 0 (รอบเช็กอิน) ยังเป็น 0 ; activity_id ว่างของงานบุญ = null', () => {
    const b = buildDeviceStatus({ ...base, project: { project_id: 374, activity_id: null, name: 'x', seq_no: 0 } });
    expect(b.seq_no).toBe(0);
    expect(b.activity_id).toBeNull();
  });

  test('ไม่มีรหัสเครื่อง → ไม่ส่ง (server ใช้ comp_id เป็น key)', () => {
    expect(buildDeviceStatus({ ...base, machineCode: '' })).toBeNull();
    expect(buildDeviceStatus({ ...base, machineCode: null })).toBeNull();
  });

  test('อ่านตัวเลขในเครื่องไม่ได้ ({}) → null ไม่ใช่ 0 ; แบตไม่รู้ → null', () => {
    const b = buildDeviceStatus({ ...base, snapshot: {}, batteryLevel: -1, batteryState: 0 });
    expect([b.pending_checkins, b.rejected_checkins, b.pending_points, b.projects_stored]).toEqual([null, null, null, null]);
    expect(b.battery).toBeNull();
    expect(b.charging).toBeNull();
  });

  test('ค่าว่าง/ช่องว่างของ string → null', () => {
    const b = buildDeviceStatus({ ...base, updateId: null, deviceModel: '  ', appVersion: undefined });
    expect([b.update_id, b.device_model, b.app_version]).toEqual([null, null, null]);
  });
});

describe('toAppMode — ตรงกับ ModeContext (ไม่มีค่า = โหมดหนึ่ง)', () => {
  test("'false' = ธรรมยาตรา ; 'true' / ไม่มี = งานบุญ", () => {
    expect(toAppMode('false')).toBe('activity');
    expect(toAppMode('true')).toBe('project');
    expect(toAppMode(null)).toBe('project');
  });
});

describe('toCharging — expo-battery BatteryState', () => {
  test('CHARGING/FULL = เสียบอยู่ ; UNPLUGGED = ไม่ได้เสียบ ; UNKNOWN = null', () => {
    expect([toCharging(2), toCharging(3), toCharging(1), toCharging(0), toCharging(undefined)]).toEqual([true, true, false, null, null]);
  });
});
