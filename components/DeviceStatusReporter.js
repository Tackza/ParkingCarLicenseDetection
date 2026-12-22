// file: components/DeviceStatusReporter.js
//
// บอก server ทุก 1 นาทีว่าเครื่องนี้อยู่กิจกรรมไหน + สถานะเครื่อง (headless, mount ครั้งเดียวที่ root — 2026-12-21)
// หน้าธรรมยาตราของแอดมินแสดงจาก lpr_device_status (mbus_app_backend YatraDevices)
//
// - ส่งตลอดที่ login อยู่ ไม่ว่าจะมีกิจกรรมหรือไม่ (ต่างจาก LocationTracker) — เครื่องที่หากิจกรรมไม่เจอคือกรณีที่อยากเห็น
// - กิจกรรมที่ส่ง = activeProject ของ ProjectContext คือตัวที่หน้าสแกนใช้จริง
// - กิจกรรมเปลี่ยน → ส่งทันที ไม่รอรอบ
// - ไม่มีคิว: ส่งไม่ได้ก็ข้าม รอบหน้าส่งค่าใหม่ทับ ; จอดับ = timer หยุด (ดู CLAUDE.md) หน้าเว็บจึงเห็นเป็น "เงียบ"

import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import axios from 'axios';
import BackgroundTimer from 'react-native-background-timer';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import {
  getActiveSession,
  getDeviceStatusSnapshot,
  getRegistersCountForId,
  getScopeId,
  getSetting,
  insertErrorLogThrottled,
} from '@/constants/Database';
import { useEnvironment } from '@/contexts/EnvironmentContext';
import { useProject } from '@/contexts/ProjectContext';
import {
  DEVICE_STATUS_ENABLED,
  DEVICE_STATUS_PATH,
  STATUS_INTERVAL_MS,
  buildDeviceStatus,
} from '@/utils/deviceStatus';

const REQUEST_TIMEOUT = 15000;

// expo-battery เป็น native (APK 2.3.0) — require ตอนใช้ เหตุผลเดียวกับ LocationTracker ; ไม่มี = null
let batteryModule;
const readBattery = async () => {
  try {
    if (batteryModule === undefined) batteryModule = require('expo-battery');
    const [level, state] = await Promise.all([
      batteryModule.getBatteryLevelAsync(),
      batteryModule.getBatteryStateAsync(),
    ]);
    return { level, state };
  } catch {
    batteryModule = null;
    return { level: null, state: null };
  }
};

const deviceModel = () => {
  const c = Platform.constants || {};
  return [c.Manufacturer, c.Model].filter(Boolean).join(' ') || null;
};

const DeviceStatusReporter = () => {
  const { activeProject } = useProject();
  const { environment } = useEnvironment();

  const projectRef = useRef(activeProject);
  useEffect(() => { projectRef.current = activeProject; }, [activeProject]);

  const apiUrl = environment === 'prod'
    ? 'https://mbus.dhammakaya.network/api'
    : 'https://mbus-test.dhammakaya.network/api';
  const apiUrlRef = useRef(apiUrl);
  useEffect(() => { apiUrlRef.current = apiUrl; }, [apiUrl]);

  const sendingRef = useRef(false);

  const send = useCallback(async () => {
    if (!DEVICE_STATUS_ENABLED || sendingRef.current) return;
    sendingRef.current = true;
    try {
      const session = await getActiveSession();
      if (!session?.lpr_token) return;

      const project = projectRef.current;
      const [machineCode, appModeSetting, snapshot, battery, scopeId] = await Promise.all([
        getSetting('machineCode'),
        getSetting('appMode'),
        getDeviceStatusSnapshot(),
        readBattery(),
        getScopeId(project),
      ]);
      const body = buildDeviceStatus({
        machineCode,
        project,
        appModeSetting,
        snapshot,
        registersCount: project ? await getRegistersCountForId(scopeId) : null,
        batteryLevel: battery.level,
        batteryState: battery.state,
        // nativeAppVersion = versionName ใน APK — expoConfig.version อ่านจาก assets/app.config ซึ่ง build ในเครื่องเคยติดค่าเก่า (1.0.0)
        appVersion: Constants.nativeAppVersion || Constants.expoConfig?.version,
        runtimeVersion: Updates.runtimeVersion || Constants.expoConfig?.runtimeVersion,
        updateId: Updates.updateId,
        deviceModel: deviceModel(),
        nowMs: Date.now(),
      });
      if (!body) return; // ยังไม่ตั้งรหัสเครื่อง

      await axios.post(`${apiUrlRef.current}${DEVICE_STATUS_PATH}`, body, {
        headers: { Authorization: `Bearer ${session.lpr_token}`, 'Content-Type': 'application/json' },
        timeout: REQUEST_TIMEOUT,
      });
    } catch (error) {
      // ไม่ log 404 — server ที่ยังไม่มี endpoint จะเขียน error ทุกนาที ; 401 ปล่อยให้ลูปเช็กอินพาไปหน้าล็อกอิน
      if (error?.response?.status !== 404) {
        insertErrorLogThrottled({
          error_type: 'DEVICE_STATUS_ERROR',
          error_message: error?.response?.data?.message || error?.message || String(error),
          error_code: error?.response?.status?.toString() || error?.code || null,
          page_name: 'DeviceStatusReporter',
          action_name: 'send',
        }).catch(() => {});
      }
    } finally {
      sendingRef.current = false;
    }
  }, []);

  // รอบละ 1 นาที (chain แบบเดียวกับลูปอื่น ไม่ใช้ setInterval)
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const loop = async () => {
      await send();
      if (!cancelled) timer = BackgroundTimer.setTimeout(loop, STATUS_INTERVAL_MS);
    };
    timer = BackgroundTimer.setTimeout(loop, 5000);
    return () => {
      cancelled = true;
      if (timer) BackgroundTimer.clearTimeout(timer);
    };
  }, [send]);

  // กิจกรรมเปลี่ยน (เข้าช่วงเวลา / หมดเวลา / สลับโหมด) → บอกทันที
  const projectKey = activeProject ? `${activeProject.project_id}|${activeProject.activity_id}` : 'none';
  const firstRef = useRef(true);
  useEffect(() => {
    if (firstRef.current) { firstRef.current = false; return; } // รอบแรกให้ loop ด้านบนส่ง
    send();
  }, [projectKey, send]);

  return null;
};

export default DeviceStatusReporter;
