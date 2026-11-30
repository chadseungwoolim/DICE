// 智能書架 명령 형식. .ino 안에 두면 아두이노가 자동으로 만드는 함수 선언이 이보다 앞에 놓여 컴파일이 깨진다.
#pragma once
#include <Arduino.h>
#ifndef NLED
#define NLED 52
#endif
enum Mode { M_IDLE, M_FIND, M_SOLO, M_ALL, M_OFF, M_CHASE };
struct Cmd {
  Mode mode = M_IDLE;
  bool target[NLED] = {};
  int solo = 0;
  uint32_t seq = 0;
};
