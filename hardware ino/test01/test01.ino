/*
 * =============================================
 *   IKGPTU Attendance System RFID Attendance System
 *   Hardware: ESP8266 + RC522 RFID + OLED + Buzzer + RTC
 * =============================================
 * 
 * WIRING:
 * RC522 RFID   -> ESP8266
 *   SDA (SS)   -> D8 (GPIO15)
 *   SCK        -> D5 (GPIO14)
 *   MOSI       -> D7 (GPIO13)
 *   MISO       -> D6 (GPIO12)
 *   RST        -> D4 (GPIO2)
 *   3.3V / GND -> 3.3V / GND
 *
 * OLED SSD1306 -> ESP8266 (I2C)
 *   SDA        -> D2 (GPIO4)
 *   SCL        -> D1 (GPIO5)
 *   VCC / GND  -> 3.3V / GND
 *
 * DS1307 RTC   -> ESP8266 (shared I2C)
 *   SDA        -> D2 / SCL -> D1
 *
 * Buzzer       -> D3 (GPIO0) with 100ohm resistor
 *
 * LIBRARIES (install via Arduino Library Manager):
 *   - ArduinoJson by Benoit Blanchon
 *   - MFRC522 by GithubCommunity
 *   - Adafruit SSD1306
 *   - Adafruit GFX Library
 *   - NTPClient by Fabrice Weinberg  <-- ADD THIS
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
#include <WiFiUdp.h>
#include <NTPClient.h>

// =============================================
//  !! CONFIGURE THESE !!
// =============================================
const char* WIFI_SSID     = "O";
const char* WIFI_PASSWORD = "12345678";

// Firebase project config (from firebase-applet-config.json)
const char* FIREBASE_PROJECT_ID = "internet-lock";
const char* FIREBASE_API_KEY    = "AIzaSyBNuVb_xmm26ws9M_m4C0mjwtKxNhdam9I";

// Copy the course ID from Firestore or the IKGPTU Attendance System URL when inside a classroom
const char* COURSE_ID = "2343GZm8aK19abGXCOHx0Qk56";
// =============================================

#define SS_PIN   D8
#define RST_PIN  D4
#define BUZZER   D3
#define OLED_WIDTH  128
#define OLED_HEIGHT 64

MFRC522 rfid(SS_PIN, RST_PIN);
Adafruit_SSD1306 display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);

// NTP — IST = UTC+5:30 = 19800 seconds offset
WiFiUDP ntpUDP;
NTPClient timeClient(ntpUDP, "pool.ntp.org", 19800, 60000);

void setup() {
  Serial.begin(115200);
  pinMode(BUZZER, OUTPUT);
  
  Wire.begin(4, 5);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED not found!");
    while (true);
  }
  showMessage("IKGPTU Attendance System", "RFID System", "Booting...", false);

  SPI.begin();
  rfid.PCD_Init();

  // WiFi Connect
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  showMessage("WiFi", "Connecting...", "", false);
  int retries = 0;
  while (WiFi.status() != WL_CONNECTED && retries < 30) {
    delay(500);
    retries++;
  }
  
  if (WiFi.status() == WL_CONNECTED) {
    timeClient.begin();
    timeClient.update();
    showMessage("WiFi OK", WiFi.localIP().toString().c_str(), "Ready to scan", false);
    beep(1, 200);
  } else {
    showMessage("WiFi FAILED", "Check credentials", "", true);
  }
  
  delay(2000);
  showIdle();
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;

  // Build UID hex string
  String uid = "";
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) uid += "0";
    uid += String(rfid.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();

  Serial.println("Card UID: " + uid);
  showMessage("Scanning...", uid.c_str(), "Please wait", false);
  
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  // 1. Check for active session
  String sessionCourseId = getActiveSession();
  if (sessionCourseId == "") {
    showMessage("No Session", "Teacher must start", "session first", true);
    beep(3, 100);
    delay(3000);
    showIdle();
    return;
  }

  // 2. Lookup student by RFID UID
  String studentData = getStudentByRfid(uid);
  if (studentData == "") {
    showMessage("Unknown Token", uid.c_str(), "Not registered", true);
    beep(2, 150);
    delay(3000);
    showIdle();
    return;
  }

  DynamicJsonDocument doc(1024);
  deserializeJson(doc, studentData);
  String studentId = doc["studentId"].as<String>();
  String studentName = doc["name"].as<String>();

  // 3. Post attendance
  bool success = postAttendance(studentId, sessionCourseId);
  
  if (success) {
    showMessage("Attendance Marked!", studentName.c_str(), "Welcome!", false);
    beep(1, 500);
  } else {
    showMessage("Error!", "Firebase write", "failed", true);
    beep(3, 100);
  }
  
  delay(3000);
  showIdle();
}

// =============================================
// Check for active session for COURSE_ID
// =============================================
String getActiveSession() {
  if (WiFi.status() != WL_CONNECTED) return "";
  
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  
  String url = "https://firestore.googleapis.com/v1/projects/" + 
               String(FIREBASE_PROJECT_ID) + 
               "/databases/(default)/documents:runQuery?key=" + 
               String(FIREBASE_API_KEY);
  
  String body = "{\"structuredQuery\":{\"from\":[{\"collectionId\":\"attendanceSessions\"}],"
                "\"where\":{\"compositeFilter\":{\"op\":\"AND\",\"filters\":["
                "{\"fieldFilter\":{\"field\":{\"fieldPath\":\"courseId\"},\"op\":\"EQUAL\",\"value\":{\"stringValue\":\"" + String(COURSE_ID) + "\"}}},"
                "{\"fieldFilter\":{\"field\":{\"fieldPath\":\"isActive\"},\"op\":\"EQUAL\",\"value\":{\"booleanValue\":true}}}"
                "]}},\"limit\":1}}";
  
  http.begin(client, url);
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(body);
  
  String courseId = "";
  if (code == 200) {
    String response = http.getString();
    DynamicJsonDocument doc(4096);
    deserializeJson(doc, response);
    if (doc[0].containsKey("document")) {
      courseId = String(COURSE_ID);
    }
  }
  
  http.end();
  return courseId;
}

// =============================================
// Lookup student by rfidUid field
// =============================================
String getStudentByRfid(String uid) {
  if (WiFi.status() != WL_CONNECTED) return "";
  
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  
  String url = "https://firestore.googleapis.com/v1/projects/" + 
               String(FIREBASE_PROJECT_ID) + 
               "/databases/(default)/documents:runQuery?key=" + 
               String(FIREBASE_API_KEY);
  
  String body = "{\"structuredQuery\":{\"from\":[{\"collectionId\":\"users\"}],"
                "\"where\":{\"compositeFilter\":{\"op\":\"AND\",\"filters\":["
                "{\"fieldFilter\":{\"field\":{\"fieldPath\":\"role\"},\"op\":\"EQUAL\",\"value\":{\"stringValue\":\"student\"}}},"
                "{\"fieldFilter\":{\"field\":{\"fieldPath\":\"rfidUid\"},\"op\":\"EQUAL\",\"value\":{\"stringValue\":\"" + uid + "\"}}}"
                "]}},\"limit\":1}}";
  
  http.begin(client, url);
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(body);
  
  String result = "";
  if (code == 200) {
    String response = http.getString();
    DynamicJsonDocument doc(8192);
    deserializeJson(doc, response);
    if (doc[0].containsKey("document")) {
      JsonObject fields = doc[0]["document"]["fields"];
      String name = fields["name"]["stringValue"].as<String>();
      String path = doc[0]["document"]["name"].as<String>();
      String uid_db = path.substring(path.lastIndexOf('/') + 1);
      result = "{\"studentId\":\"" + uid_db + "\",\"name\":\"" + name + "\"}";
    }
  }
  
  http.end();
  return result;
}

// =============================================
// POST attendance to Firestore
// =============================================
bool postAttendance(String studentId, String courseId) {
  if (WiFi.status() != WL_CONNECTED) return false;

  // Get current time from NTP
  timeClient.update();
  time_t epochTime = timeClient.getEpochTime();
  struct tm* t = gmtime(&epochTime);
  char isoDate[25];
  sprintf(isoDate, "%04d-%02d-%02dT%02d:%02d:%02dZ",
    t->tm_year + 1900, t->tm_mon + 1, t->tm_mday,
    t->tm_hour, t->tm_min, t->tm_sec);

  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  
  String url = "https://firestore.googleapis.com/v1/projects/" + 
               String(FIREBASE_PROJECT_ID) + 
               "/databases/(default)/documents/attendance?key=" + 
               String(FIREBASE_API_KEY);
  
  String body = "{\"fields\":{"
                "\"studentId\":{\"stringValue\":\"" + studentId + "\"},"
                "\"courseId\":{\"stringValue\":\"" + courseId + "\"},"
                "\"status\":{\"stringValue\":\"present\"},"
                "\"date\":{\"stringValue\":\"" + String(isoDate) + "\"},"
                "\"source\":{\"stringValue\":\"rfid_hardware\"}"
                "}}";
  
  http.begin(client, url);
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(body);
  http.end();
  
  return (code == 200 || code == 201);
}

// =============================================
// OLED Helpers
// =============================================
void showMessage(const char* line1, const char* line2, const char* line3, bool isError) {
  display.clearDisplay();
  display.setTextColor(WHITE);
  
  if (isError) {
    display.fillRect(0, 0, 128, 14, WHITE);
    display.setTextColor(BLACK);
    display.setTextSize(1);
    display.setCursor(4, 3);
    display.print(line1);
    display.setTextColor(WHITE);
  } else {
    display.setTextSize(1);
    display.setCursor(0, 0);
    display.println(line1);
  }
  
  display.setTextSize(1);
  display.setCursor(0, 20);
  display.println(line2);
  display.setCursor(0, 36);
  display.println(line3);
  display.display();
}

void showIdle() {
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(WHITE);
  display.setCursor(16, 2);
  display.println("IKGPTU Attendance System Ready");
  display.drawLine(0, 13, 128, 13, WHITE);
  display.setCursor(8, 28);
  display.println("Tap RFID token");
  display.setCursor(18, 42);
  display.println("to check in");
  display.display();
}

void beep(int times, int duration) {
  for (int i = 0; i < times; i++) {
    digitalWrite(BUZZER, HIGH);
    delay(duration);
    digitalWrite(BUZZER, LOW);
    if (i < times - 1) delay(100);
  }
}
