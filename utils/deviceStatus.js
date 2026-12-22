// file: utils/deviceStatus.js
//
// สถานะของเครื่องที่ส่งให้หน้าธรรมยาตราทุก 1 นาที (heartbeat, 2026-12-21) — components/DeviceStatusReporter.js เป็นคนทำ I/O
// เทสต์อยู่ที่ utils/__tests__/deviceStatus.test.js
//
// จุดประสงค์หลัก: รู้ว่าแต่ละเครื่องอยู่กิจกรรมไหนตอนนี้ แม้ยังไม่ได้สแกน — เครื่องเลือกกิจกรรมเองจากนาฬิกาในเครื่อง
// จึงส่งสิ่งที่ทำให้เลือกผิดไปด้วย: เวลาบนเครื่อง, โหมด, จำนวนกิจกรรมในเครื่อง, จำนวนที่คร่อมเวลาตอนนี้

import { toBatteryPercent, toCompId, formatLocalTimestamp } from './routeTracking';

/** ส่งทุกกี่ ms — หน้าเว็บถือว่าเครื่องหายเมื่อเงียบเกิน 3 นาที (YatraDevices::OFFLINE_MINUTES) */
export const STATUS_INTERVAL_MS = 60_000;
export const DEVICE_STATUS_PATH = '/lpr/device-status';
/** ปิดเป็น false ได้ถ้าต้องหยุดส่ง (ไม่มีคิวในเครื่อง ค่าล่าสุดทับค่าเก่าอยู่แล้ว) */
export const DEVICE_STATUS_ENABLED = true;

/** setting appMode: 'false' = โหมดสอง ธรรมยาตรา (activity) ; อย่างอื่น = โหมดหนึ่ง งานบุญ (project) — ตรงกับ ModeContext */
export const toAppMode = (appModeSetting) => (appModeSetting === 'false' ? 'activity' : 'project');

/** expo-battery BatteryState: 2 CHARGING, 3 FULL (เสียบอยู่) → true ; 1 UNPLUGGED → false ; 0 UNKNOWN / อื่น ๆ → null */
export const toCharging = (batteryState) => {
  if (batteryState === 2 || batteryState === 3) return true;
  if (batteryState === 1) return false;
  return null;
};

const intOrNull = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const strOrNull = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/**
 * body ของ POST /lpr/device-status (mbus_backend DeviceStatusController)
 * ไม่มีรหัสเครื่อง → null (server ใช้ comp_id เป็น key ของแถว)
 * ไม่มีกิจกรรม → project_id / activity_id / project_name เป็น null แต่ยังส่ง — นี่คือกรณีที่อยากเห็นที่สุด
 */
export const buildDeviceStatus = ({
  machineCode,
  project,
  appModeSetting,
  snapshot = {},
  registersCount,
  batteryLevel,
  batteryState,
  appVersion,
  runtimeVersion,
  updateId,
  deviceModel,
  nowMs,
}) => {
  const compId = toCompId(machineCode);
  if (compId == null) return null;
  return {
    comp_id: compId,
    project_id: intOrNull(project?.project_id),
    activity_id: intOrNull(project?.activity_id),
    project_name: strOrNull(project?.name),
    seq_no: intOrNull(project?.seq_no),
    app_mode: toAppMode(appModeSetting),
    projects_stored: intOrNull(snapshot.projects_stored),
    projects_active_now: intOrNull(snapshot.projects_active_now),
    registers_count: intOrNull(registersCount),
    pending_checkins: intOrNull(snapshot.pending_checkins),
    rejected_checkins: intOrNull(snapshot.rejected_checkins),
    pending_points: intOrNull(snapshot.pending_points),
    battery: toBatteryPercent(batteryLevel),
    charging: toCharging(batteryState),
    app_version: strOrNull(appVersion),
    runtime_version: strOrNull(runtimeVersion),
    update_id: strOrNull(updateId),
    device_model: strOrNull(deviceModel),
    device_time: formatLocalTimestamp(nowMs),
  };
};
