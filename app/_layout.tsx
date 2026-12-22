// ต้องอยู่บนสุดก่อน import อื่น — metro ใช้ไฟล์นี้เป็น input ของ NativeWind
// ถ้าไม่ import ที่ไหนเลย utility class จะไม่ถูกฉีดเข้า bundle และ className จะไม่มีผล
import "../global.css";

import { EnvironmentProvider } from "@/contexts/EnvironmentContext";
import { SyncProvider } from "@/contexts/SyncContext";
import { DefaultTheme, ThemeProvider } from "@react-navigation/native";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { warmUpOnDeviceOcr } from "../utils/lprOcr";
import { setupDatabase } from "../constants/Database";
import { AuthProvider } from "../contexts/AuthContext";
import { ModeProvider } from "../contexts/ModeContext";
import { PrinterProvider } from "../contexts/PrinterContext";
import { ProjectProvider } from "../contexts/ProjectContext";

import CheckInSyncManager from "../components/CheckInSyncManager";
import LocationTracker from "../components/LocationTracker";
import DeviceStatusReporter from "../components/DeviceStatusReporter";

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded] = useFonts({
    SpaceMono: require("../assets/fonts/SpaceMono-Regular.ttf"),
    "Sarabun-Regular": require("../assets/fonts/Sarabun-Regular.ttf"),
    "Sarabun-SemiBold": require("../assets/fonts/Sarabun-SemiBold.ttf"), // ตัวหนังสือบนสลิป
  });

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  // 2. เพิ่ม useEffect สำหรับการตั้งค่าฐานข้อมูล
  useEffect(() => {
    // โค้ดส่วนนี้จะทำงานแค่ครั้งเดียวตอนแอปเริ่ม
    console.log("Initializing database...");
    setupDatabase();
    // โหลดโมเดล OCR บนเครื่องล่วงหน้า (~0.4 วิ) เพื่อไม่ให้สแกนครั้งแรกต้องรอ
    // ไม่ throw — ถ้าโหลดไม่สำเร็จจะไป fallback ที่ Cloud Run เอง
    warmUpOnDeviceOcr();
  }, []);

  if (!loaded) {
    return null;
  }

  return (
    <EnvironmentProvider>
      <AuthProvider>
        <SyncProvider>
          <ProjectProvider>
            <ModeProvider>
              <PrinterProvider>
              <ThemeProvider value={DefaultTheme}>
                <CheckInSyncManager />
                {/* เส้นทางเดินของเครื่อง — เก็บเฉพาะตอนจอเปิดและมีกิจกรรม ดู CLAUDE.md § Route tracking */}
                <LocationTracker />
                {/* บอกหน้าธรรมยาตราทุก 1 นาทีว่าเครื่องอยู่กิจกรรมไหน — ส่งแม้ไม่มีกิจกรรม ดู CLAUDE.md § Device status */}
                <DeviceStatusReporter />
                <Stack screenOptions={{ headerShown: false }}>
                  <Stack.Screen name="login" />
                  <Stack.Screen name="bluetooth-setup" />
                  <Stack.Screen name="(tabs)" />
                </Stack>
              </ThemeProvider>
              </PrinterProvider>
            </ModeProvider>
          </ProjectProvider>
        </SyncProvider>
      </AuthProvider>
    </EnvironmentProvider>
  );
}
