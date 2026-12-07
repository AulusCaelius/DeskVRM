cmake_minimum_required(VERSION 3.20)
project(DeskVRM LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_definitions(-DUNICODE -D_UNICODE -DNOMINMAX)

include(FetchContent)
FetchContent_Declare(
  nlohmann_json
  URL https://github.com/nlohmann/json/releases/download/v3.11.3/json.tar.xz
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_MakeAvailable(nlohmann_json)

set(WEBVIEW2_DIR "" CACHE PATH "Path to extracted Microsoft.Web.WebView2 NuGet package")
if(NOT WEBVIEW2_DIR)
  message(FATAL_ERROR "Please pass -DWEBVIEW2_DIR=<path to Microsoft.Web.WebView2>")
endif()

add_executable(DeskVRM WIN32
  main.cpp
  StateStore.cpp
  UserLibraryManager.cpp
  WebResourceRouter.cpp
  StageWindow.cpp
  LibraryWindow.cpp
)

target_include_directories(DeskVRM PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}"
  "${WEBVIEW2_DIR}/build/native/include"
)

target_link_libraries(DeskVRM PRIVATE
  nlohmann_json::nlohmann_json
  "${WEBVIEW2_DIR}/build/native/x64/WebView2Loader.dll.lib"
  dwmapi
  shlwapi
  shell32
  comdlg32
  ole32
  user32
  gdi32
)

if(MSVC)
  target_compile_options(DeskVRM PRIVATE /utf-8 /W3)
endif()
