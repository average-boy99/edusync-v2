#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

#define OLED_WIDTH 128
#define OLED_HEIGHT 64
#define OLED_ADDR 0x3C
#define PIR_PIN 2
#define MIC_PIN A0

Adafruit_SSD1306 display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);

// ---------------- Expressions ----------------
enum Expr {NEUTRAL, HAPPY, BLINK, ANGRY, SAD, SHOCKED, SMUG, SLEEPING, DEADPAN};
Expr currentExpr = NEUTRAL;
Expr targetExpr = NEUTRAL;

// ---------------- PIR ----------------
bool pirState = false;
bool pirLast = false;
unsigned long pirTriggeredAt = 0;
const unsigned long PIR_EXPR_DURATION = 3000; // 3 seconds

// ---------------- Eye geometry ----------------
const int CX = OLED_WIDTH/2;
const int CY = OLED_HEIGHT/2;
const int EYE_R = 30;
const int IRIS_BASE = 12;

// ---------------- Animation ----------------
float eyelid = 0.0;
float eyelidTarget = 0.0;
float eyelidSpeed = 0.06;
bool isBlinking = false;
unsigned long lastAutoBlink = 0;
int nextBlinkDelay = 2000;

float irisX = 0, irisY = 0;
float targetX = 0, targetY = 0;
float irisLerp = 0.06;
float pulse = 0.0;
bool pulseUp = true;
float pulseSpeed = 0.015;

// ---------------- Tears ----------------
struct Drop { bool active; float x,y,vy; int life; };
#define MAX_DROPS 6
Drop drops[MAX_DROPS];

// ---------------- Glitch ----------------
unsigned long lastGlitch = 0;
int glitchInterval = 800;
bool glitchActive = false;

// ---------------- Mic ----------------
float micLevel = 0.0;
float micSmooth = 0.0;
float micPeak = 0.0;

// ---------------- Timing ----------------
unsigned long tLast = 0;
const int FRAME_MS = 30;

// ---------------- Utility ----------------
float clampf(float v, float a, float b) { return v < a ? a : (v > b ? b : v); }

// ---------------- Setup ----------------
void setup(){
  display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR);
  display.clearDisplay();
  pinMode(MIC_PIN, INPUT);
  pinMode(PIR_PIN, INPUT);
  randomSeed(analogRead(0));
  for(int i=0;i<MAX_DROPS;i++) drops[i].active=false;
  lastAutoBlink=millis();
  nextBlinkDelay=random(2500,6000);
  lastGlitch=millis();

  Serial.begin(9600); // Serial Monitor
}

// ---------------- Main Loop ----------------
void loop(){
  unsigned long now = millis();
  if(now - tLast < FRAME_MS) return;
  tLast = now;

  // PIR check
  pirState = digitalRead(PIR_PIN);
  if(pirState && !pirLast){
    setExpression(HAPPY);        
    pirTriggeredAt = now;        
    Serial.println("PIR triggered → Expression set to HAPPY");
  }
  pirLast=pirState;

  // Reset to NEUTRAL after duration
  if(currentExpr == HAPPY && (now - pirTriggeredAt > PIR_EXPR_DURATION)){
    setExpression(NEUTRAL);
    Serial.println("Expression reverted to NEUTRAL");
  }

  sampleMic();
  updateBlinking();
  updateIrisMotion();
  updatePulse();
  updateDrops();
  updateGlitch();
  drawFrame();
}

// ---------------- Mic ----------------
void sampleMic(){
  int v = analogRead(MIC_PIN);
  float centered = (v-512)/512.0;
  float level = fabs(centered);
  micSmooth = micSmooth*0.85 + level*0.15;
  micPeak = max(micPeak*0.995,micSmooth);
  micLevel = micSmooth;
  pulseSpeed = 0.008 + clampf(micLevel*2.0,0.0,1.0)*0.03;
}

// ---------------- Blinking ----------------
void requestBlink(){ eyelidTarget=1.0; isBlinking=true; }

void updateBlinking(){
  if(!isBlinking && millis()-lastAutoBlink>nextBlinkDelay){
    isBlinking=true; eyelidTarget=1.0;
  }
  if(isBlinking){
    eyelid += (eyelidTarget-eyelid)*0.5;
    if(eyelidTarget>=1.0 && eyelid>0.98) eyelidTarget=0.0;
    else if(eyelidTarget<=0.0 && eyelid<0.02){
      isBlinking=false; lastAutoBlink=millis(); nextBlinkDelay=random(2200,6500);
    }
  }else{
    eyelid += (exprLidTarget(currentExpr)-eyelid)*eyelidSpeed;
  }
  if(targetExpr!=currentExpr){ currentExpr=targetExpr; }
}

float exprLidTarget(Expr e){
  switch(e){
    case ANGRY: return 0.15; case SAD: return 0.25; case SMUG: return 0.05;
    case SLEEPING: return 1.0; case DEADPAN: return 0.3; case BLINK: return 1.0;
    default: return 0.0;
  }
}

// ---------------- Iris ----------------
void updateIrisMotion(){
  if(random(0,100)<6){ targetX=random(-100,100)/100.0; targetY=random(-50,50)/100.0; }
  if(currentExpr==ANGRY){ targetX=0.25; targetY=-0.08; }
  if(currentExpr==SAD){ targetX=-0.12; targetY=0.2; }
  if(currentExpr==SMUG){ targetX=-0.25; targetY=-0.05; }
  irisX += (targetX-irisX)*irisLerp;
  irisY += (targetY-irisY)*irisLerp;
}

// ---------------- Pulse ----------------
void updatePulse(){
  if(pulseUp) pulse+=pulseSpeed; else pulse-=pulseSpeed;
  if(pulse>=1.0)pulseUp=false;
  if(pulse<=0.0)pulseUp=true;
  if(currentExpr==SHOCKED) pulse=1.0;
}

// ---------------- Drops ----------------
void updateDrops(){
  if(currentExpr==SAD||currentExpr==SMUG||random(0,1000)<6) spawnDrop();
  for(int i=0;i<MAX_DROPS;i++){
    if(!drops[i].active) continue;
    drops[i].y+=drops[i].vy; drops[i].vy+=0.18; drops[i].life--;
    if(drops[i].y>OLED_HEIGHT+4||drops[i].life<=0) drops[i].active=false;
  }
}

void spawnDrop(){
  for(int i=0;i<MAX_DROPS;i++){
    if(!drops[i].active){
      drops[i].active=true;
      float px=CX+irisX*(EYE_R*0.6)+random(-6,6);
      drops[i].x=clampf(px,8,OLED_WIDTH-8);
      drops[i].y=CY+EYE_R*0.6; drops[i].vy=0.3+random(0,100)/100.0; drops[i].life=random(40,140);
      break;
    }
  }
}

// ---------------- Glitch ----------------
void updateGlitch(){
  if(millis()-lastGlitch>glitchInterval){
    lastGlitch=millis();
    glitchActive=(random(0,100)<35);
    glitchInterval=random(300,1500);
  }
}

// ---------------- Draw ----------------
void drawFrame(){
  display.clearDisplay();

  if(glitchActive && random(0,100)<30){
    for(int i=0;i<60;i++){display.drawPixel(random(0,OLED_WIDTH-1),random(0,OLED_HEIGHT-1),SSD1306_WHITE);}
  }

  int scanStep=(glitchActive?2:3);
  for(int y=0;y<OLED_HEIGHT;y+=scanStep){ if(glitchActive&&random(0,100)<20) continue; display.drawFastHLine(0,y,OLED_WIDTH,SSD1306_WHITE); }

  display.drawCircle(CX,CY,EYE_R,SSD1306_WHITE);
  if(!glitchActive) display.drawCircle(CX,CY,EYE_R-2,SSD1306_WHITE);

  int irisPx=CX+int(irisX*(EYE_R*0.5));
  int irisPy=CY+int(irisY*(EYE_R*0.35));
  int irisR=IRIS_BASE+int(pulse*4+micLevel*6);

  int glitchOffsetX=(glitchActive&&random(0,100)<30)?random(-4,4):0;
  irisPx+=glitchOffsetX;

  display.fillCircle(irisPx,irisPy,irisR,SSD1306_WHITE);
  int pupilR=max(1,irisR/2);
  display.fillCircle(irisPx,irisPy,pupilR,SSD1306_BLACK);

  if(!glitchActive){ display.drawCircle(irisPx,irisPy,irisR-2,SSD1306_WHITE); display.drawCircle(irisPx,irisPy,irisR-5,SSD1306_WHITE);}
  display.fillCircle(irisPx-irisR/3,irisPy-irisR/3,max(1,irisR/6),SSD1306_WHITE);

  drawExpressionOverlays(currentExpr);

  int lidPx=int(eyelid*(OLED_HEIGHT/2));
  if(lidPx>0){ display.fillRect(0,0,OLED_WIDTH,lidPx,SSD1306_BLACK); display.fillRect(0,OLED_HEIGHT-lidPx,OLED_WIDTH,lidPx,SSD1306_BLACK); }

  drawDrops();
  display.display();
}

// ---------------- Expression overlays ----------------
void drawExpressionOverlays(Expr e){
  switch(e){
    case ANGRY:
      display.drawLine(CX-EYE_R+8,CY-10,CX-6,CY-18,SSD1306_WHITE);
      display.drawLine(CX+6,CY-18,CX+EYE_R-8,CY-10,SSD1306_WHITE);
      break;
    case SAD:
      display.fillRect(CX-12,CY+EYE_R/2-4,8,4,SSD1306_WHITE);
      display.fillRect(CX+4,CY+EYE_R/2-4,8,4,SSD1306_WHITE);
      break;
    case SMUG:
      display.drawLine(CX-18,CY-18,CX-4,CY-22,SSD1306_WHITE);
      display.fillRect(CX+4,CY-14,18,4,SSD1306_BLACK);
      break;
    case DEADPAN:
      display.drawLine(CX-18,CY,CX+18,CY,SSD1306_WHITE);
      break;
    case SHOCKED:
      for(int i=0;i<8;i++){ float a=i*(3.14159*2/8); int x=CX+int(cos(a)*(IRIS_BASE+10)); int y=CY+int(sin(a)*(IRIS_BASE+6)); display.drawPixel(x,y,SSD1306_WHITE); }
      break;
    default: break;
  }
}

// ---------------- Tears ----------------
void drawDrops(){
  for(int i=0;i<MAX_DROPS;i++){
    if(!drops[i].active) continue;
    int x=int(drops[i].x),y=int(drops[i].y);
    display.fillCircle(x,y,1,SSD1306_WHITE);
    display.drawPixel(x,y+2,SSD1306_WHITE);
    display.drawPixel(x+1,y+1,SSD1306_WHITE);
    display.drawPixel(x-1,y+1,SSD1306_WHITE);
  }
}

// ---------------- Set Expression ----------------
void setExpression(Expr e){
  if(targetExpr != e){
    targetExpr=e;
    currentExpr=e; // instant update
    Serial.print("Expression changed to: ");
    switch(e){
      case NEUTRAL: Serial.println("NEUTRAL"); break;
      case HAPPY: Serial.println("HAPPY"); break;
      case ANGRY: Serial.println("ANGRY"); break;
      case SAD: Serial.println("SAD"); break;
      case SHOCKED: Serial.println("SHOCKED"); break;
      case SMUG: Serial.println("SMUG"); break;
      case SLEEPING: Serial.println("SLEEPING"); break;
      case DEADPAN: Serial.println("DEADPAN"); break;
      case BLINK: Serial.println("BLINK"); break;
    }
  }
  if(e==BLINK) eyelidTarget=1.0;
  if(e==SLEEPING) eyelid=1.0;
  if(e==SHOCKED) pulse=1.0;
}
