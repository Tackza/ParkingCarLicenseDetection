
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
// import AsyncStorage from '@react-native-async-storage/async-storage';
import ViewShot, { captureRef } from 'react-native-view-shot';
import { insertCheckIn, insertErrorLog, updateCheckInPrintedStatus } from '../constants/Database';
import { useProject } from '../contexts/ProjectContext';
import { printReceiptImage, waitForPrinterReady } from '../utils/printer';

// route params ของ expo-router เป็น string เสมอ และค่า null จะกลายเป็นข้อความ "null"
// ถ้าปล่อยผ่านไปตรงๆ จะได้ register_id = "null" (truthy) ส่งขึ้น server
const paramToIntOrNull = (value) => {
  if (value === undefined || value === null || value === '' || value === 'null' || value === 'undefined') {
    return null;
  }
  const parsed = parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
};

export default function PassengerCountScreen() {
  const router = useRouter();
  const params = useLocalSearchParams(); // ดึงข้อมูลที่ส่งมาจากหน้า ScanScreen
  const foundRegisterData = params.foundRegisterData
    ? JSON.parse(params.foundRegisterData)
    : null;
  const initialPassengers = (params.passenger || '0|0|0|0').split('|');
  const [passengerCount, setPassengerCount] = useState(initialPassengers[0] || '0');
  const [childCount, setChildCount] = useState(initialPassengers[1] || '0');
  const [monkCount, setMonkCount] = useState(initialPassengers[2] || '0');
  const [noviceCount, setNoviceCount] = useState(initialPassengers[3] || '0');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const receiptRef = useRef();
  const { activeProject } = useProject();

  // Flags จาก /lpr/projects — โปรเจกต์ที่ไม่ต้องนับเด็ก/สามเณร
  const hideChildQty = activeProject?.not_show_child_qty === true;
  const hideNoviceQty = activeProject?.not_show_novice_qty === true;
  // สลิปส่วนที่ 2 (เบิกอาหาร) — แสดงเป็นค่าเริ่มต้น ซ่อนเฉพาะเมื่อโปรเจกต์ตั้งค่า show_slip_section_2 = false
  const showSlipSection2 = activeProject?.show_slip_section_2 !== false;

  // ค่าที่ใช้ทั้งใน receipt และตอนบันทึก — ถูกบีบเป็น '0' ถ้าซ่อน
  // ป้องกันค่าค้างจาก params.passenger ปะปนไปบนใบเสร็จและในฐานข้อมูล
  const displayChildCount = hideChildQty ? '0' : childCount;
  const displayNoviceCount = hideNoviceQty ? '0' : noviceCount;

  // ฟังก์ชันสำหรับเพิ่ม/ลด 
  const handleCountChange = (setter, currentValue, change) => {
    const currentNum = parseInt(currentValue, 10) || 0;
    const newNum = Math.max(0, currentNum + change); // ไม่ให้ต่ำกว่า 0
    setter(newNum.toString());
  };

  const handleTextChange = (text, setter) => {
    // กรองให้รับเฉพาะตัวเลข 0-9 เท่านั้น
    const numericValue = text.replace(/[^0-9]/g, '');
    setter(numericValue);
  };

  const formatPassengerInfo = (passengerCount, childCount, monkCount, noviceCount) => {
    const segments = [];

    const people = parseInt(passengerCount || 0) + parseInt(childCount || 0); // รวมผู้ใหญ่กับเด็ก
    const monks = parseInt(monkCount || 0);
    const novices = parseInt(noviceCount || 0);

    if (people > 0) {
      segments.push(`${people} คน`);
    }
    if (monks > 0) {
      segments.push(`${monks} รูป`);
    }
    if (novices > 0) {
      segments.push(`สณ${novices} รูป`);
    }
    // join('/') เพื่อไม่ให้มี slash นำหน้าเมื่อมีแต่พระ/สามเณร
    return segments.join('/') || '-- คน';

  };


  const resetForm = () => {
    setChildCount('0');
    setMonkCount('0');
    setNoviceCount('0');
    setPassengerCount('0');
    return router.push('/main');
  }


  // ฟังก์ชันสุดท้าย: ยืนยัน บันทึก และพิมพ์
  const handleConfirmAndPrint = async () => {
    if (isSubmitting) return;

    const finalPassengerCount = parseInt(passengerCount, 10) || 0;
    // ถ้าโปรเจกต์ตั้ง flag ว่าไม่ต้องนับ ให้บังคับเป็น 0 เพื่อไม่ให้ค่าค้างจาก state หรือ params หลุดไป
    const finalChildCount = hideChildQty ? 0 : (parseInt(childCount, 10) || 0);
    const finalMonkCount = parseInt(monkCount, 10) || 0;
    const finalNoviceCount = hideNoviceQty ? 0 : (parseInt(noviceCount, 10) || 0);

    setIsSubmitting(true);
    Keyboard.dismiss();

    // ✅ เครื่องพิมพ์ไม่พร้อม (กระดาษหมด ฝาเปิด) → ค้างไว้ที่หน้านี้ ยังไม่บันทึก
    //    ให้เจ้าหน้าที่เติมกระดาษแล้วกดพิมพ์อีกครั้ง จะได้ไม่มีเช็กอินที่ไม่มีสลิป
    if (!(await waitForPrinterReady())) {
      setIsSubmitting(false);
      return;
    }

    try {
      const plateProvinceBKK = params.plate_province == 'กรุงเทพมหานคร' ? 'กทม.' : params.plate_province;
      // ✅ 4. สร้าง Object ที่สมบูรณ์เพื่อบันทึกลง check_ins
      const finalCheckInData = {
        project_id: params.project_id,
        // ✅ activity_id เคยตกหล่นตรงนี้ ทำให้ check-in ของโหมด 1 ขึ้น server โดยไม่มีกิจกรรม
        activity_id: paramToIntOrNull(params.activity_id),
        register_id: paramToIntOrNull(params.register_id),
        detect_plate_no: params.detect_plate_no,
        detect_plate_province: params.detect_plate_province,
        plate_no: params.plate_no,
        plate_province: plateProvinceBKK,
        is_plate_manual: params.is_plate_manual,
        photo_path: params.photo_path,
        bus_type: params.bus_type,
        // สร้าง string ผู้โดยสารจากค่าล่าสุดในหน้านี้
        passenger: `${finalPassengerCount}|${finalChildCount}|${finalMonkCount}|${finalNoviceCount}`,
        note: '',
        comp_id: params.comp_id,
        seq_no: paramToIntOrNull(params.seq_no),
        printed: 1, // หน้านี้คือการพิมพ์ (แก้เป็น 0 ด้านล่างถ้าพิมพ์ไม่สำเร็จจริง)
        // ✅ เคยตกหล่นเช่นกัน ทำให้ insertCheckIn ใส่ default 1 เสมอ สถิติ OCR ล่มของโหมด 1 จึงผิดทั้งหมด
        ocr_connected: paramToIntOrNull(params.ocr_connected) ?? 1,
        created_by: params.created_by,
        // พิกัดตอนถ่ายรูป มาจาก scan.js ผ่าน params (เป็นสตริง insertCheckIn แปลงเอง)
        latitude: params.latitude,
        longitude: params.longitude,
        location_accuracy: params.location_accuracy,
      };



      // ✅ รับค่าผลลัพธ์จาก insertCheckIn
      const result = await insertCheckIn(finalCheckInData);

      // ✅ ตรวจสอบว่าบันทึกสำเร็จหรือไม่
      if (!result || !result.lastInsertRowId || result.changes === 0) {
        throw new Error('ไม่สามารถบันทึกข้อมูลลงฐานข้อมูลได้');
      }

      // ✅ 6. พิมพ์ใบเสร็จ (รอให้ receipt render ค่าล่าสุดก่อน)
      setTimeout(() => {
        printSavedCheckIn(result.lastInsertRowId);
      }, 500);

    } catch (error) {
      Alert.alert('ข้อผิดพลาด', `ไม่สามารถบันทึกหรือพิมพ์ได้: ${error.message}`);
      setIsSubmitting(false);
    }
  };

  // พิมพ์สลิปของ check-in ที่บันทึกลงเครื่องแล้ว
  // แยกออกมาเพื่อให้ "ลองพิมพ์อีกครั้ง" ใช้แถวเดิมได้ ไม่ต้อง insert ซ้ำ
  // เดิมโค้ดส่วนนี้อยู่ใน setTimeout ที่ไม่มี try/catch — try/catch ข้างนอกจับไม่ได้เพราะคนละ tick
  // พิมพ์พังจึงเงียบสนิท ไม่ navigate และ isSubmitting ค้าง true จนปุ่มยืนยันตาย
  const printSavedCheckIn = async (checkInId) => {
    try {
      const uri = await captureRef(receiptRef, {
        format: 'png', quality: 1.0, result: 'base64',
      });
      await printReceiptImage(uri);

      // ✅ ยืนยันว่าพิมพ์สำเร็จจริง (สำคัญกรณีกด "ลองพิมพ์อีกครั้ง" หลังเคยถูก mark เป็น 0)
      await updateCheckInPrintedStatus(checkInId, 1);

      router.push('/main'); // กลับไปหน้าหลักหลังพิมพ์เสร็จ
    } catch (printError) {
      console.error('Failed to print receipt:', printError);
      // ✅ บันทึกตามความจริง: ข้อมูลถูกบันทึกแล้วแต่ยังไม่ได้พิมพ์
      await updateCheckInPrintedStatus(checkInId, 0);
      insertErrorLog({
        comp_id: params.comp_id || null,
        error_type: 'PRINT_ERROR',
        error_message: printError?.message || 'Failed to print receipt',
        error_code: printError?.code || null,
        page_name: 'passenger_count',
        action_name: 'printSavedCheckIn',
        user_id: paramToIntOrNull(params.created_by),
      }).catch(e => console.error('Failed to log error:', e));

      Alert.alert(
        'พิมพ์ไม่สำเร็จ',
        // PRINTER_* (กระดาษหมด ฝาเปิด…) จากเครื่องพิมพ์ในตัวบอกสาเหตุได้ตรงๆ — ดู utils/printer.js
        'บันทึกข้อมูลลงเครื่องเรียบร้อยแล้ว แต่พิมพ์ใบลงทะเบียนไม่สำเร็จ\n'
          + (printError?.code?.startsWith?.('PRINTER_') ? printError.message : 'ตรวจสอบเครื่องพิมพ์แล้วลองอีกครั้งได้'),
        [
          { text: 'ไม่พิมพ์', style: 'cancel', onPress: () => resetForm() },
          { text: 'ลองพิมพ์อีกครั้ง', onPress: () => printSavedCheckIn(checkInId) },
        ],
        { cancelable: false }
      );
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.tabMobile}>
      </View>
      <ScrollView style={styles.container}
        contentContainerStyle={styles.contentContainer} keyboardShouldPersistTaps="handled">

        <View style={styles.card}>

          <View style={styles.infoContainer}>
            {/* <Text >ทะเบียน: </Text> */}
            <Text style={styles.label}>{params.plate_no} {params.plate_province}</Text>
            <View style={styles.chipContainer}>
              <Text style={styles.chipText}>{params.bus_type}</Text>
            </View>
          </View>

          <View style={styles.countersWrapper}>
            {/* Passenger Counter */}
            <View style={styles.counterSection}>
              <Text style={styles.labelTypePassager}>ผู้ใหญ่</Text>
              <View style={styles.counterContainer}>
                <TouchableOpacity style={styles.counterButton} onPress={() => handleCountChange(setPassengerCount, passengerCount, -1)}>
                  <Text style={styles.counterButtonText}>-</Text>
                </TouchableOpacity>
                <TextInput
                  style={styles.counterInput}
                  value={passengerCount}
                  onChangeText={(text) => handleTextChange(text, setPassengerCount)}
                  keyboardType="number-pad"
                  textAlign="center"
                  selectTextOnFocus={true}
                />
                <TouchableOpacity style={styles.counterButton} onPress={() => handleCountChange(setPassengerCount, passengerCount, 1)}>
                  <Text style={styles.counterButtonText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Child Counter */}
            {!hideChildQty && (
              <View style={styles.counterSection}>
                <Text style={styles.labelTypePassager}>เด็ก</Text>
                <View style={styles.counterContainer}>
                  <TouchableOpacity style={styles.counterButton} onPress={() => handleCountChange(setChildCount, childCount, -1)}>
                    <Text style={styles.counterButtonText}>-</Text>
                  </TouchableOpacity>
                  <TextInput
                    style={styles.counterInput}
                    value={childCount}
                    onChangeText={(text) => handleTextChange(text, setChildCount)}
                    keyboardType="number-pad"
                    textAlign="center"
                    selectTextOnFocus={true}
                  />
                  <TouchableOpacity style={styles.counterButton} onPress={() => handleCountChange(setChildCount, childCount, 1)}>
                    <Text style={styles.counterButtonText}>+</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* Monk Counter */}
            <View style={styles.counterSection}>
              <Text style={styles.labelTypePassager}>พระ</Text>
              <View style={styles.counterContainer}>
                <TouchableOpacity style={styles.counterButton} onPress={() => handleCountChange(setMonkCount, monkCount, -1)}>
                  <Text style={styles.counterButtonText}>-</Text>
                </TouchableOpacity>
                <TextInput
                  style={styles.counterInput}
                  value={monkCount}
                  onChangeText={(text) => handleTextChange(text, setMonkCount)}
                  keyboardType="number-pad"
                  textAlign="center"
                  selectTextOnFocus={true}
                />
                <TouchableOpacity style={styles.counterButton} onPress={() => handleCountChange(setMonkCount, monkCount, 1)}>
                  <Text style={styles.counterButtonText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Child Monk Counter */}
            {!hideNoviceQty && (
              <View style={styles.counterSection}>
                <Text style={styles.labelTypePassager}>สามเณร</Text>
                <View style={styles.counterContainer}>
                  <TouchableOpacity style={styles.counterButton} onPress={() => handleCountChange(setNoviceCount, noviceCount, -1)}>
                    <Text style={styles.counterButtonText}>-</Text>
                  </TouchableOpacity>
                  <TextInput
                    style={styles.counterInput}
                    value={noviceCount}
                    onChangeText={(text) => handleTextChange(text, setNoviceCount)}
                    keyboardType="number-pad"
                    textAlign="center"
                    selectTextOnFocus={true}
                  />
                  <TouchableOpacity style={styles.counterButton} onPress={() => handleCountChange(setNoviceCount, noviceCount, 1)}>
                    <Text style={styles.counterButtonText}>+</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>

          <View style={styles.buttonContainer}>
            <TouchableOpacity style={styles.cancelButton}
              onPress={resetForm}>
              <Text style={styles.buttonTextFooter}>ยกเลิก</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.confirmButton, isSubmitting && styles.buttonDisabled]}
              onPress={handleConfirmAndPrint}
              disabled={isSubmitting}
            >
              {isSubmitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonTextFooter}>บันทึกและพิมพ์</Text>}
            </TouchableOpacity>
          </View>
        </View>

        {/* Hidden Receipt for printing */}
        <View style={{ position: 'absolute', left: -10000 }}>
        {/* <View > */}
          <ViewShot ref={receiptRef} style={styles.receiptContainer}>
            <Text style={styles.textCenter}>! เอกสารสำคัญ ห้ามทำหาย !</Text>

            <View style={[styles.receiptRow, { marginTop: 1, marginBottom: 1 }]}>
              <Text style={styles.receiptMetaText}>#{params.comp_id || '--'}</Text>
              <Text style={styles.receiptMetaText}>{params.code || '--'}</Text>
            </View>

            <Text style={styles.receiptTitle}>ใบลงทะเบียนรถ</Text>
            <Text style={styles.receiptSubtitle}>{activeProject?.name || 'ไม่พบชื่อโปรเจกต์'}</Text>
            <View style={styles.divider} />
            <View style={styles.receiptRow}>
              <Text style={styles.receiptLabel}>ทะเบียนรถ:</Text><Text style={styles.receiptValue}>{params.plate_no}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptLabel}>จังหวัด:</Text><Text style={styles.receiptValue}>{params.plate_province}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptLabel}>ประเภทรถ:</Text><Text style={styles.receiptValue}>{params.bus_type.replace("รถ", "")}</Text>
            </View>
            {foundRegisterData && (
              <>

                <View style={styles.receiptRow}>
                  <Text style={styles.receiptLabel}>จุดออกรถ:</Text><Text style={styles.receiptValue}>{foundRegisterData.station_name}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptLabel}>จังหวัด:</Text><Text style={styles.receiptValue}>{foundRegisterData.station_province}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptLabel}>ผู้โดยสาร:</Text>
                  <Text style={styles.receiptValue}>{formatPassengerInfo(passengerCount, displayChildCount, monkCount, displayNoviceCount)}</Text>
                </View>
              </>
            )}
            <View style={styles.receiptRow}>
              <Text style={styles.receiptLabel}>เวลาลงทะเบียน:</Text>
              <Text style={[styles.receiptValue, styles.receiptTime]}>
                {new Date().toLocaleDateString('th-TH-u-ca-buddhist', {
                  year: 'numeric', month: '2-digit', day: 'numeric',
                  hour: '2-digit', minute: '2-digit',
                })}
              </Text>
            </View>

            {showSlipSection2 && (
              <>
            <View style={styles.sectionDivider} />
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.receiptMetaText, styles.sectionHeaderSide, { textAlign: 'right' }]}>
                {params.code || '--'}
              </Text>
            </View>
            {/* --- ✅ 2. เพิ่มส่วนที่ 2 สำหรับเบิกอาหาร --- */}
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.receiptTitle, styles.sectionHeaderCenter]}>ใบลงทะเบียนส่วนที่ 2</Text>
           
            </View>

            <Text style={styles.receiptTitle}>สำหรับเบิกอาหารสาธุชน</Text>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptLabel}>ทะเบียนรถ:</Text><Text style={styles.receiptValue}>{params.plate_no}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptLabel}>ทะเบียนจังหวัด:</Text><Text style={styles.receiptValue}>{params.plate_province}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptLabel}>ผู้โดยสารรวม:</Text>
              {/* แสดงยอดรวมตัวใหญ่ๆ */}
              <Text style={[styles.receiptValue, styles.totalPassengerValue]}>{formatPassengerInfo(passengerCount, displayChildCount, monkCount, displayNoviceCount)}</Text>
            </View>

            {/* ✅ 3. เพิ่มช่องเซ็นชื่อ */}
            <View style={styles.signatureOverallContainer}>
              <View style={styles.signatureSingleBox}>
                <Text style={styles.signatureLabel}>รับอาหารเช้า</Text>
                <View style={styles.signatureLongLine} />
              </View>
              <View style={{ height: 15 }} />

              <View style={styles.signatureSingleBox}>
                <Text style={styles.signatureLabel}>รับอาหารกลางวัน</Text>
                <View style={styles.signatureLongLine} />
              </View>
            </View>
              </>
            )}
          </ViewShot>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  contentContainer:
    { padding: 0, justifyContent: 'center', flexGrow: 1 },
  card: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 0,
    paddingHorizontal: 20,
    paddingVertical: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 5,
  },
  title: { fontSize: 24, fontWeight: 'bold', color: '#2c3e50', textAlign: 'center', marginBottom: 20 },
  infoContainer: {
    marginBottom: 15,
    padding: 15,
    paddingVertical: 5,
    backgroundColor: '#f1f3f5',
    borderRadius: 10,
    width: '100%',           // ทำให้ container เต็มความกว้างจอ (หรือ parent)
    alignItems: 'center',    // << สำคัญ: จัดให้ลูกทุกตัวอยู่กึ่งกลางแนวนอน
    paddingVertical: 10,
    marginTop: 20,
    // borderLeftWidth: 5,
    // borderLeftColor: '#3498db',
  },
  // totalPassengerValue: { // สไตล์สำหรับยอดรวม
  //   fontSize: 20, // ใหญ่ขึ้น
  //   // fontWeight: 'bold', // เน้น
  //   color: '#1A1A1A', // สีเข้ม
  // },
  passengerDetailText: { // สไตล์สำหรับรายละเอียด (ถ้าใช้)
    fontSize: 14,
    color: '#555',
    fontFamily: 'Sarabun-Regular',
    marginTop: -2, // ลดช่องว่างเล็กน้อย
  },
  infoText: {
    fontSize: 16,
    color: '#34495e',
    marginBottom: 5,
    fontWeight: '600',
    textAlign: 'left',
  },
  counterSection: {},
  label: {
    fontSize: 17,
    fontWeight: '600',
    color: '#2c3e50',
    marginBottom: 10,
    textAlign: 'center'
  },
  labelTypePassager: {
    fontSize: 16,
    fontWeight: '600',
    color: '#2c3e50',
    marginBottom: 2,
    textAlign: 'center'
  },

  counterContainer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  counterButton: {
    backgroundColor: '#3498db',
    width: 40, height: 40, borderRadius: 30,
    justifyContent: 'center', alignItems: 'center',
    marginHorizontal: 15,
  },
  counterButtonText: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  counterInput: {
    borderWidth: 1, borderColor: '#ced4da',
    borderRadius: 15, width: 100, height: 60,
    fontSize: 28,
    fontWeight: 'bold',
    color: '#2c3e50',
    textAlign: 'center',
  },
  buttonContainer: {
    flexDirection: 'row',
    marginTop: 10,
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 30,
  },
  confirmButton: {
    backgroundColor: '#2ecc71',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
  },
  cancelButton: {
    backgroundColor: '#e74c3c',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
  },
  buttonTextFooter: { fontSize: 20, fontWeight: '600', color: '#fff' },
  buttonText: { color: '#fff', fontSize: 18, fontWeight: '600' },
  buttonDisabled: { backgroundColor: '#95a5a6' },
  // ตัวหนังสือบนสลิปต้องดำล้วน (#000) และ SemiBold: ภาพถูกย่อ 600 → 384 จุดแล้วพิมพ์ได้แค่ขาว/ดำ
  // สีเทาหรือฟอนต์ Regular เส้นเหลือ 1-2 จุดแล้วขาดหาย (สลิปจริง 22 ธ.ค. 2026)
  receiptContainer: {
    backgroundColor: '#fff',
     padding: 0, 
     marginTop: 0, 
     width: 300
  },
  textCenter: {
    textAlign: 'center',
    fontSize: 20,
    color: '#000',
    fontFamily: 'Sarabun-SemiBold',
  },
  receiptTitle: {
    fontSize: 22,
    color: '#000',
    fontFamily: 'Sarabun-SemiBold',
    textAlign: 'center',
    marginBottom: 5,
  },
  receiptSubtitle: {
    fontSize: 19,
    color: '#000',
    fontFamily: 'Sarabun-SemiBold',
    textAlign: 'center',
    marginBottom: 15,
  },
  divider: { borderBottomWidth: 1, borderBottomColor: '#000', marginVertical: 3 },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginVertical: -2,
  },

  receiptLabel: {
    fontSize: 17, // SemiBold ที่ 18 กว้างเกินช่อง 'เวลาลงทะเบียน:' ตกบรรทัด
    color: '#000',
    fontFamily: 'Sarabun-SemiBold',
    paddingTop: 3,
    flex: 2, // Allow label to take space but shrink if needed
  },
  // วันเวลาเต็มช่องพอดีที่ 22 — ลดให้ไม่ตกบรรทัด
  receiptTime: { fontSize: 20 },
  receiptValue: {
    fontSize: 22,
    color: '#000',
    fontFamily: 'Sarabun-SemiBold',
    flex: 3, // Allow value to take remaining space
    textAlign: 'right', // Align text to right
    flexWrap: 'wrap', // Allow wrapping
  },
  tabMobile: {
    height: 25,
    backgroundColor: 'black',
    borderBottomWidth: 1,
    // borderColor:'#e9ecef',
    justifyContent: 'center',
    alignItems: 'center'
  },
  receiptMetaText: { // สไตล์สำหรับ User ID และ Reg ID
    fontSize: 18,
    color: '#000',
    fontFamily: 'Sarabun-SemiBold',
  },

  signatureOverallContainer: { // Container สำหรับจัดวางช่องเซ็นชื่อ
    flexDirection: 'column',
    alignItems: 'center',
    marginTop: 0,
    marginBottom: 10,
  },
  signatureSingleBox: { // กรอบของแต่ละช่องเซ็นชื่อ
    alignItems: 'start', // จัดเนื้อหาภายในกล่องให้อยู่กึ่งกลาง
    width: '100%',
    marginTop: 0       // กำหนดความกว้างให้เหมาะสม
  },
  signatureLabel: { // ข้อความกำกับ (รับอาหารเช้า/กลางวัน)
    fontSize: 18,
    color: '#000',
    fontFamily: 'Sarabun-SemiBold',
    marginBottom: 5, // ลดระยะห่างลงอีก
  },
  signatureLine: { // เส้นประสำหรับเซ็นชื่อ
    fontSize: 16,
    color: '#555',
    letterSpacing: 1,
  },
  signatureLongLine: {
    borderBottomWidth: 1,      // ความหนาของเส้น
    borderBottomColor: '#000', // สีของเส้น
    borderStyle: 'dashed',     // ทำให้เป็นเส้นประ
    marginTop: 40,              // ระยะห่างจาก Label ด้านบน

  },

  sectionDivider: { // Style for the new separator
    borderBottomWidth: 2,
    borderBottomColor: '#000',
    borderStyle: 'dashed', // Make it dashed
    marginVertical: 5, // Add more vertical space around it
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-around', // Distributes space

  },
  sectionHeaderText: {
    fontSize: 16,
    // fontWeight: 'bold',
    fontFamily: 'Sarabun-Regular',
    color: '#333',
  },
  sectionHeaderCenter: {
    textAlign: 'left',
  },
  sectionHeaderSide: {
    flex: 1, // Gives left and right equal flexible space
  },

  // Renamed from sectionTitle for clarity
  sectionTitle: {
    fontSize: 14, // Slightly smaller
    textAlign: 'center',
    marginBottom: 10,
    fontFamily: 'Sarabun-Regular',
    color: '#555',
  },
  chipText: {
    flexDirection: 'row',
    backgroundColor: '#3498db',
    color: '#fff',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    fontSize: 17,
    overflow: 'hidden',
    maxWidth: 150,
    alignItems: 'center',
    fontWeight: '500',
  },
  chipContainer: {
    backgroundColor: '#007AFF', // สีพื้นหลังของ Chip (สีฟ้าตัวอย่าง)
    borderRadius: 25,          // ทำให้ขอบโค้งมน (ค่าสูงๆ จะเป็นทรงแคปซูล)
    paddingVertical: 6,        // ระยะห่างภายใน Chip (บน-ล่าง)
    paddingHorizontal: 16,
  },
  chipText: {
    // นี่คือข้อความที่อยู่ใน Chip
    color: 'white',
    fontSize: 14,
    fontWeight: '500',
  },
  countersWrapper: {
    flex: 1,
    justifyContent: 'space-around',
    paddingVertical: 20,
  },
});

