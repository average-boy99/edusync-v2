/*
 * ══════════════════════════════════════════════════════════════
 *   IKGPTU Attendance System RFID Attendance System  v3.0
 *   ESP8266 NodeMCU + RC522 + OLED SSD1306 + Buzzer + DS1307
 * ══════════════════════════════════════════════════════════════
 *
 *  [ RC522 RFID ]       [ NodeMCU Pin ]    [ GPIO ]
 *    SDA  (SS)     →       D8             GPIO15
 *    SCK           →       D5             GPIO14
 *    MOSI          →       D7             GPIO13
 *    MISO          →       D6             GPIO12
 *    RST           →       D0             GPIO16  ← SAFE (D4=boot pin!)
 *    3.3V / GND    →       3V3 / GND
 *
 *  [ OLED SSD1306 I2C ] [ NodeMCU Pin ]
 *    SDA           →       D2  (GPIO4)
 *    SCL           →       D1  (GPIO5)
 *    VCC / GND     →       3V3 / GND
 *
 *  [ DS1307 RTC ]       [ NodeMCU Pin ]   (shared I2C bus)
 *    SDA / SCL     →       D2 / D1
 *
 *  [ Buzzer ]           [ NodeMCU Pin ]
 *    Signal        →       D3  (GPIO0)   + 100Ω resistor
 *
 * ══════════════════════════════════════════════════════════════
 *  LIBRARIES — install via Arduino Library Manager
 *    ESP8266WiFi, ESP8266HTTPClient, WiFiClientSecure (built-in)
 *    ArduinoJson          by Benoit Blanchon
 *    MFRC522              by GithubCommunity
 *    Adafruit SSD1306     by Adafruit
 *    Adafruit GFX Library by Adafruit
 *    NTPClient            by Fabrice Weinberg
 *    RTClib               by Adafruit
 * ══════════════════════════════════════════════════════════════
 */

#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <WiFiUDP.h>
#include <NTPClient.h>
#include <RTClib.h>

// ══════════════════════════════════════════════════════════════
//  !! CONFIGURE THESE — EDIT BEFORE UPLOADING !!
// ══════════════════════════════════════════════════════════════
//
//  CHECKLIST:
//  [x] 1. FIREBASE_PROJECT_ID  — matches firebase-applet-config.json
//  [x] 2. FIREBASE_API_KEY     — matches firebase-applet-config.json
//  [ ] 3. WIFI_SSID            — your hotspot name (letter O, not digit 0)
//  [ ] 4. WIFI_PASSWORD        — your hotspot password
//  [x] 5. COURSE_ID            — verified from Firebase Console (MATH course)
//
//  HOW TO FIND COURSE_ID:
//    Firebase Console → Firestore → courses → open MATH doc → copy Document ID
// ══════════════════════════════════════════════════════════════

const char* WIFI_SSID     = "O";           // ← Letter O (hotspot name)
const char* WIFI_PASSWORD = "12345678";    // ← Your hotspot password

const char* FIREBASE_PROJECT_ID = "internet-lock";
const char* FIREBASE_API_KEY    = "AIzaSyBNuVb_xmm26ws9M_m4C0mjwtKxNhdam9I";

const char* COURSE_ID = "3GZm8aK19abGXCOHx0Qk";  // ← MATH course (verified)

// ──────────────────────────────────────────────────────────────
//  PIN DEFINITIONS
// ──────────────────────────────────────────────────────────────
#define SS_PIN    D8   // RC522 SDA/SS
#define RST_PIN   D0   // RC522 RST ← D0/GPIO16 is SAFE (D4=boot/LED pin!)
#define BUZZER    D3   // Buzzer
#define OLED_ADDR 0x3C
#define OLED_WIDTH  128
#define OLED_HEIGHT  64

// ──────────────────────────────────────────────────────────────
//  SETTINGS
// ──────────────────────────────────────────────────────────────
#define WIFI_CONNECT_TIMEOUT_MS  20000  // 20s for hotspot DHCP
#define MAX_RETRIES              3      // retry each Firestore call up to 3x
#define RETRY_DELAY_MS           1500  // wait 1.5s between retries
#define SCAN_QUEUE_SIZE          10    // offline queue capacity

// ──────────────────────────────────────────────────────────────
//  HARDWARE OBJECTS
// ──────────────────────────────────────────────────────────────
MFRC522           rfid(SS_PIN, RST_PIN);
Adafruit_SSD1306  display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);
RTC_DS1307        rtc;

// NTP — UTC (offset=0, Z suffix = correct UTC stored in Firestore)
WiFiUDP    ntpUDP;
NTPClient  timeClient(ntpUDP, "pool.ntp.org", 0, 60000);

// ──────────────────────────────────────────────────────────────
//  STATE
// ──────────────────────────────────────────────────────────────
bool oledAvailable = false;
bool rtcAvailable  = false;

// Session cache — avoids re-querying Firestore on every scan
String        cachedSessionId       = "";   // actual Firestore session doc ID
String        cachedSessionCourseId = "";   // courseId for that session
unsigned long lastSessionCheck      = 0;
#define SESSION_CACHE_TTL  120000   // refresh every 2 minutes

// Offline scan queue
struct ScanEntry { String uid; bool pending; };
ScanEntry scanQueue[SCAN_QUEUE_SIZE];
int       queueCount = 0;

// WiFi reconnect throttle
unsigned long lastWifiRetry = 0;

// ──────────────────────────────────────────────────────────────
//  DISPLAY / LOGGING — auto falls back to Serial if no OLED
// ──────────────────────────────────────────────────────────────
void logPrint(const char* l1, const char* l2, const char* l3, bool isError) {
  Serial.print(F("[IKGPTU Attendance System] "));
  Serial.print(l1); Serial.print(F(" | "));
  Serial.print(l2); Serial.print(F(" | "));
  Serial.print(l3);
  if (isError) Serial.print(F("  !! ERROR !!"));
  Serial.println();

  if (!oledAvailable) return;

  display.clearDisplay();
  display.setTextColor(WHITE);
  if (isError) {
    display.fillRect(0, 0, 128, 14, WHITE);
    display.setTextColor(BLACK);
    display.setTextSize(1);
    display.setCursor(4, 3);
    display.print(l1);
    display.setTextColor(WHITE);
  } else {
    display.setTextSize(1);
    display.setCursor(0, 0);
    display.println(l1);
  }
  display.setTextSize(1);
  display.setCursor(0, 20); display.println(l2);
  display.setCursor(0, 36); display.println(l3);
  display.display();
}

void showIdle() {
  Serial.println(F("[IKGPTU Attendance System] IDLE — waiting for RFID scan..."));
  if (!oledAvailable) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(WHITE);
  display.setCursor(16, 2);  display.println(F("IKGPTU Attendance System Ready"));
  display.drawLine(0, 13, 128, 13, WHITE);
  display.setCursor(8, 28);  display.println(F("Tap RFID token"));
  display.setCursor(18, 42); display.println(F("to check in"));
  display.display();
}

void beep(int times, int ms) {
  for (int i = 0; i < times; i++) {
    digitalWrite(BUZZER, HIGH); delay(ms);
    digitalWrite(BUZZER, LOW);
    if (i < times - 1) delay(100);
  }
}

// ──────────────────────────────────────────────────────────────
//  TIME — NTP with retry, RTC fallback
// ──────────────────────────────────────────────────────────────
String getIsoTimestamp() {
  char buf[25];
  if (WiFi.status() == WL_CONNECTED) {
    timeClient.update();
    time_t epoch = timeClient.getEpochTime();
    if (epoch > 1700000000UL) {
      struct tm* t = gmtime(&epoch);
      sprintf(buf, "%04d-%02d-%02dT%02d:%02d:%02dZ",
        t->tm_year+1900, t->tm_mon+1, t->tm_mday,
        t->tm_hour, t->tm_min, t->tm_sec);
      return String(buf);
    }
  }
  if (rtcAvailable) {
    DateTime now = rtc.now();
    sprintf(buf, "%04d-%02d-%02dT%02d:%02d:%02d.000Z",
      now.year(), now.month(), now.day(),
      now.hour(), now.minute(), now.second());
    return String(buf);
  }
  return String(F("1970-01-01T00:00:00Z"));
}

// ──────────────────────────────────────────────────────────────
//  WIFI
// ──────────────────────────────────────────────────────────────
bool connectWiFi() {
  Serial.print(F("[WiFi] Connecting to: ")); Serial.println(WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (millis() - start > WIFI_CONNECT_TIMEOUT_MS) {
      Serial.println(F("[WiFi] Timeout"));
      return false;
    }
    delay(300);
    Serial.print(F("."));
  }
  Serial.println();
  Serial.print(F("[WiFi] Connected! IP: ")); Serial.println(WiFi.localIP());
  return true;
}

void ensureWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiRetry < 5000) return;
  lastWifiRetry = millis();
  Serial.println(F("[WiFi] Reconnecting..."));
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

// ──────────────────────────────────────────────────────────────
//  FIRESTORE — with 3-retry logic (proven pattern from test01)
//  No client.setTimeout() — let SSL take as long as it needs
// ──────────────────────────────────────────────────────────────

// --- Check for active attendance session ---
// Returns the Firestore session DOCUMENT ID (e.g. "xK9mT2Lp..."),
// NOT the courseId. This is stored in attendance records so the
// web app can match RFID attendance to the correct session.
String getActiveSession() {
  if (WiFi.status() != WL_CONNECTED) {
    if (cachedSessionId != "") {
      Serial.println(F("[Session] Offline — using cache"));
      return cachedSessionId;
    }
    return "";
  }

  // Use cached session if still fresh
  if (cachedSessionId != "" &&
      millis() - lastSessionCheck < SESSION_CACHE_TTL) {
    return cachedSessionId;
  }

  String url = String(F("https://firestore.googleapis.com/v1/projects/")) +
               FIREBASE_PROJECT_ID +
               F("/databases/(default)/documents:runQuery?key=") +
               FIREBASE_API_KEY;

  String body = String(F("{\"structuredQuery\":{\"from\":[{\"collectionId\":\"attendanceSessions\"}],"))
              + F("\"where\":{\"compositeFilter\":{\"op\":\"AND\",\"filters\":[")
              + F("{\"fieldFilter\":{\"field\":{\"fieldPath\":\"courseId\"},\"op\":\"EQUAL\",\"value\":{\"stringValue\":\"") + COURSE_ID + F("\"}}},")
              + F("{\"fieldFilter\":{\"field\":{\"fieldPath\":\"isActive\"},\"op\":\"EQUAL\",\"value\":{\"booleanValue\":true}}}")
              + F("]}},\"limit\":1}}");

  String result = "";

  for (int attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    WiFiClientSecure client;
    // NOTE: setInsecure() skips certificate verification.
    // On ESP8266, loading a full CA cert bundle requires extra flash.
    // Acceptable for this closed LAN deployment; replace with
    // client.setFingerprint() or a CA cert if public exposure is added.
    client.setInsecure();
    HTTPClient http;
    http.begin(client, url);
    http.addHeader(F("Content-Type"), F("application/json"));
    int code = http.POST(body);

    if (code == 200) {
      String resp = http.getString();
      DynamicJsonDocument doc(4096);
      DeserializationError jsonErr = deserializeJson(doc, resp);
      if (jsonErr) {
        Serial.print(F("[Session] JSON parse error: ")); Serial.println(jsonErr.c_str());
        http.end(); break;
      }
      if (doc[0].containsKey("document")) {
        // Extract the actual session document ID from the full resource path
        // Path format: "projects/{id}/databases/(default)/documents/attendanceSessions/{docId}"
        String fullPath = doc[0]["document"]["name"].as<String>();
        String sessionDocId = fullPath.substring(fullPath.lastIndexOf('/') + 1);

        cachedSessionId       = sessionDocId;
        cachedSessionCourseId = String(COURSE_ID);
        lastSessionCheck      = millis();
        result = sessionDocId;
        Serial.print(F("[Session] Active session ID: ")); Serial.println(sessionDocId);
      } else {
        cachedSessionId       = "";
        cachedSessionCourseId = "";
        Serial.println(F("[Session] No active session"));
      }
      http.end();
      break;
    } else {
      Serial.print(F("[Session] HTTP error: ")); Serial.print(code);
      Serial.print(F(" (attempt ")); Serial.print(attempt); Serial.println(F(")"));
      http.end();
      if (attempt < MAX_RETRIES) {
        if (cachedSessionId != "") {
          Serial.println(F("[Session] Using stale cache"));
          return cachedSessionId;
        }
        delay(RETRY_DELAY_MS);
      }
    }
  }

  return result;
}

// --- Lookup student by RFID UID ---
String getStudentByRfid(const String& uid) {
  if (WiFi.status() != WL_CONNECTED) return "";

  String url = String(F("https://firestore.googleapis.com/v1/projects/")) +
               FIREBASE_PROJECT_ID +
               F("/databases/(default)/documents:runQuery?key=") +
               FIREBASE_API_KEY;

  String body = String(F("{\"structuredQuery\":{\"from\":[{\"collectionId\":\"users\"}],"))
              + F("\"where\":{\"compositeFilter\":{\"op\":\"AND\",\"filters\":[")
              + F("{\"fieldFilter\":{\"field\":{\"fieldPath\":\"role\"},\"op\":\"EQUAL\",\"value\":{\"stringValue\":\"student\"}}},")
              + F("{\"fieldFilter\":{\"field\":{\"fieldPath\":\"rfidUid\"},\"op\":\"EQUAL\",\"value\":{\"stringValue\":\"") + uid + F("\"}}}")
              + F("]}},\"limit\":1}}");

  String result = "";

  for (int attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    WiFiClientSecure client;
    client.setInsecure(); // See note in getActiveSession() re: SSL trade-off
    HTTPClient http;
    http.begin(client, url);
    http.addHeader(F("Content-Type"), F("application/json"));
    int code = http.POST(body);

    if (code == 200) {
      String resp = http.getString();
      DynamicJsonDocument doc(4096);
      DeserializationError jsonErr = deserializeJson(doc, resp);
      if (jsonErr) {
        Serial.print(F("[Student] JSON parse error: ")); Serial.println(jsonErr.c_str());
        http.end(); break;
      }
      if (doc[0].containsKey("document")) {
        JsonObject fields = doc[0]["document"]["fields"];
        String name   = fields["name"]["stringValue"].as<String>();
        String path   = doc[0]["document"]["name"].as<String>();
        String studId = path.substring(path.lastIndexOf('/') + 1);
        result = "{\"studentId\":\"" + studId + "\",\"name\":\"" + name + "\"}";
        Serial.print(F("[Student] Found: ")); Serial.println(name);
      } else {
        Serial.println(F("[Student] UID not registered in Firestore"));
      }
      http.end();
      break;
    } else {
      Serial.print(F("[Student] HTTP error: ")); Serial.print(code);
      Serial.print(F(" (attempt ")); Serial.print(attempt); Serial.println(F(")"));
      http.end();
      if (attempt < MAX_RETRIES) delay(RETRY_DELAY_MS);
    }
  }

  return result;
}

// --- POST attendance record ---
// sessionId = Firestore attendance session document ID.
// This field is critical — the web app uses it to link RFID
// attendance to the correct lecture session in the register.
bool postAttendance(const String& studentId, const String& courseId,
                    const String& isoDate, const String& sessionId) {
  if (WiFi.status() != WL_CONNECTED) return false;

  String url = String(F("https://firestore.googleapis.com/v1/projects/")) +
               FIREBASE_PROJECT_ID +
               F("/databases/(default)/documents/attendance?key=") +
               FIREBASE_API_KEY;

  String body = String(F("{\"fields\":{"))
              + F("\"studentId\":{\"stringValue\":\"") + studentId  + F("\"},")
              + F("\"courseId\":{\"stringValue\":\"")  + courseId   + F("\"},")
              + F("\"sessionId\":{\"stringValue\":\"") + sessionId  + F("\"},")
              + F("\"status\":{\"stringValue\":\"present\"},")
              + F("\"date\":{\"stringValue\":\"")      + isoDate    + F("\"},")
              + F("\"source\":{\"stringValue\":\"rfid_hardware\"}")
              + F("}}");

  for (int attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    WiFiClientSecure client;
    client.setInsecure(); // See note in getActiveSession() re: SSL trade-off
    HTTPClient http;
    http.begin(client, url);
    http.addHeader(F("Content-Type"), F("application/json"));
    int code = http.POST(body);
    http.end();

    bool ok = (code == 200 || code == 201);
    Serial.print(F("[POST] Attendance HTTP code: ")); Serial.print(code);
    Serial.print(F(" (attempt ")); Serial.print(attempt); Serial.println(F(")"));

    if (ok) return true;
    if (attempt < MAX_RETRIES) delay(RETRY_DELAY_MS);
  }

  return false;
}

// ──────────────────────────────────────────────────────────────
//  OFFLINE QUEUE
// ──────────────────────────────────────────────────────────────
void addToQueue(const String& uid) {
  if (queueCount >= SCAN_QUEUE_SIZE) {
    // Drop oldest
    for (int i = 0; i < SCAN_QUEUE_SIZE - 1; i++) scanQueue[i] = scanQueue[i+1];
    queueCount = SCAN_QUEUE_SIZE - 1;
  }
  scanQueue[queueCount++] = { uid, true };
  Serial.print(F("[Queue] Added UID: ")); Serial.print(uid);
  Serial.print(F(" | Size: ")); Serial.println(queueCount);
}

void flushQueue() {
  if (queueCount == 0 || WiFi.status() != WL_CONNECTED) return;

  String sessionId = getActiveSession();
  if (sessionId == "") { Serial.println(F("[Queue] No session — held")); return; }

  Serial.print(F("[Queue] Flushing ")); Serial.print(queueCount); Serial.println(F(" scan(s)..."));

  for (int i = 0; i < queueCount; i++) {
    if (!scanQueue[i].pending) continue;

    String studentData = getStudentByRfid(scanQueue[i].uid);
    if (studentData == "") {
      if (WiFi.status() == WL_CONNECTED) {
        scanQueue[i].pending = false;  // genuine unknown card
        Serial.println(F("[Queue] Unknown UID — dropped"));
      }
      continue;
    }

    DynamicJsonDocument doc(512);
    DeserializationError jsonErr = deserializeJson(doc, studentData);
    if (jsonErr) {
      Serial.print(F("[Queue] JSON parse error: ")); Serial.println(jsonErr.c_str());
      continue;
    }
    String studentId   = doc["studentId"].as<String>();
    String studentName = doc["name"].as<String>();
    String ts          = getIsoTimestamp();

    if (postAttendance(studentId, COURSE_ID, ts, sessionId)) {
      Serial.print(F("[Queue] Flushed: ")); Serial.println(studentName);
      scanQueue[i].pending = false;
      beep(1, 200);
    } else {
      Serial.println(F("[Queue] Flush failed — retry next loop"));
    }
  }

  // Compact
  int n = 0;
  for (int i = 0; i < queueCount; i++)
    if (scanQueue[i].pending) scanQueue[n++] = scanQueue[i];
  queueCount = n;
  Serial.print(F("[Queue] Remaining: ")); Serial.println(queueCount);
}

// ══════════════════════════════════════════════════════════════
//  SETUP
// ══════════════════════════════════════════════════════════════
void setup() {
  Serial.begin(115200);
  delay(100);
  Serial.println(F("\n\n╔══════════════════════════════╗"));
  Serial.println(F(  "║  IKGPTU Attendance System RFID System v3.0   ║"));
  Serial.println(F(  "╚══════════════════════════════╝"));

  pinMode(BUZZER, OUTPUT);
  Wire.begin(4, 5);  // SDA=D2, SCL=D1

  // OLED auto-detect
  if (display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {
    oledAvailable = true;
    display.clearDisplay();
    display.setTextSize(1); display.setTextColor(WHITE);
    display.setCursor(20, 10); display.println(F("IKGPTU Attendance System v3.0"));
    display.setCursor(10, 30); display.println(F("RFID Attendance"));
    display.display();
    Serial.println(F("[OLED] Display found"));
  } else {
    oledAvailable = false;
    Serial.println(F("[OLED] NOT FOUND — using Serial Monitor"));
  }

  SPI.begin();
  rfid.PCD_Init();
  Serial.println(F("[RFID] RC522 initialized"));

  // RTC auto-detect
  if (rtc.begin()) {
    rtcAvailable = true;
    Serial.println(F("[RTC] DS1307 OK"));
  } else {
    Serial.println(F("[RTC] NOT FOUND — NTP only"));
  }

  // WiFi
  logPrint("WiFi", "Connecting...", WIFI_SSID, false);
  bool wifiOk = connectWiFi();

  if (wifiOk) {
    timeClient.begin();
    // Retry NTP until we get a valid year
    int ntpTries = 0;
    do {
      timeClient.update();
      delay(500);
      ntpTries++;
    } while (timeClient.getEpochTime() < 1700000000UL && ntpTries < 10);

    String ts = getIsoTimestamp();
    beep(1, 300);
    String ip = WiFi.localIP().toString();
    logPrint("WiFi Connected!", ip.c_str(), "Ready to scan", false);
    Serial.print(F("[NTP] Time synced: ")); Serial.println(ts);
  } else {
    beep(2, 150);
    logPrint("WiFi FAILED", "Offline mode ON", "Scans will queue", true);
  }

  delay(2000);
  showIdle();
}

// ══════════════════════════════════════════════════════════════
//  MAIN LOOP
// ══════════════════════════════════════════════════════════════
void loop() {
  // 1. Keep WiFi alive
  ensureWiFi();

  // 2. Flush offline queue
  flushQueue();

  // 3. Wait for card
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
    delay(50);
    return;
  }

  // 4. Read UID
  String uid = "";
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) uid += "0";
    uid += String(rfid.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  Serial.print(F("[RFID] Card scanned: ")); Serial.println(uid);
  logPrint("Card Detected", uid.c_str(), "Processing...", false);
  beep(1, 80);

  // 5. Check session — getActiveSession() now returns the actual
  //    Firestore session DOCUMENT ID (not just the courseId).
  String sessionDocId = getActiveSession();
  if (sessionDocId == "") {
    logPrint("No Active Session", "Teacher must start", "a session first", true);
    beep(3, 100);
    delay(3000);
    showIdle();
    return;
  }

  // 6. Lookup student (3 retries built in)
  if (WiFi.status() != WL_CONNECTED) {
    addToQueue(uid);
    logPrint("Scan Queued!", "WiFi offline", "Will sync later", false);
    beep(2, 100);
    delay(2500);
    showIdle();
    return;
  }

  String studentData = getStudentByRfid(uid);
  if (studentData == "") {
    logPrint("Unknown Token", uid.c_str(), "Not registered", true);
    beep(2, 150);
    delay(3000);
    showIdle();
    return;
  }

  // 7. Parse student
  DynamicJsonDocument doc(512);
  DeserializationError jsonErr = deserializeJson(doc, studentData);
  if (jsonErr) {
    logPrint("Parse Error", "Student data", jsonErr.c_str(), true);
    beep(3, 80);
    delay(2000);
    showIdle();
    return;
  }
  String studentId   = doc["studentId"].as<String>();
  String studentName = doc["name"].as<String>();

  // 8. Post attendance with session ID so the web app can
  //    link this record to the correct lecture session.
  String timestamp = getIsoTimestamp();
  bool success = postAttendance(studentId, COURSE_ID, timestamp, sessionDocId);

  if (success) {
    logPrint("Present!", studentName.c_str(), timestamp.substring(11,19).c_str(), false);
    beep(1, 600);
  } else {
    addToQueue(uid);
    logPrint("Upload Failed", "Scan Queued", studentName.c_str(), true);
    beep(3, 80);
  }

  delay(3000);
  showIdle();
}
