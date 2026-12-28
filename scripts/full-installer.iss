#ifndef Version
  #error Missing Version
#endif
#define OutputRoot "..\dist\release-" + Version
#define Bundle OutputRoot + "\foobar-smartshuffle-full-" + Version
[Setup]
AppId=foobar-smartshuffle
AppName=foobar2000 智能随机完整版
AppVersion={#Version}
DefaultDirName={commonpf64}\foobar2000
UsePreviousAppDir=no
DisableDirPage=no
DisableProgramGroupPage=yes
AppendDefaultDirName=no
CreateAppDir=yes
DirExistsWarning=no
Uninstallable=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputRoot}
OutputBaseFilename=foobar-smartshuffle-full-{#Version}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
SetupLogging=yes
CloseApplications=no
RestartApplications=no

[Languages]
Name: "zh"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Messages]
SelectDirDesc=选择已有的 foobar2000 x64 便携版目录
SelectDirLabel3=需要已安装 Columns UI、JSplitter 和 WebView2 运行时。安装前将正常退出目标播放器并备份配置。
FinishedLabel=智能随机完整版已安装。请打开 foobar2000 使用新版界面。

[Files]
Source: "{#Bundle}\*"; DestDir: "{tmp}\smartshuffle"; Flags: recursesubdirs ignoreversion deleteafterinstall
Source: "..\build\python313\*.dll"; DestDir: "{tmp}\smartshuffle\python"; Flags: ignoreversion deleteafterinstall
Source: "..\build\python313\python.exe"; DestDir: "{tmp}\smartshuffle\python"; Flags: ignoreversion deleteafterinstall
Source: "..\build\python313\DLLs\*"; DestDir: "{tmp}\smartshuffle\python\DLLs"; Flags: ignoreversion deleteafterinstall
Source: "..\build\python313\Lib\*"; Excludes: "site-packages,*.pyc,__pycache__,test,tkinter,idlelib,ensurepip"; DestDir: "{tmp}\smartshuffle\python\Lib"; Flags: recursesubdirs ignoreversion deleteafterinstall
Source: "invoke-full-install.ps1"; DestDir: "{tmp}\smartshuffle"; Flags: ignoreversion deleteafterinstall

[Code]
var
  InstallOK: Boolean;

function GetCustomSetupExitCode: Integer;
begin
  if InstallOK then Result := 0 else Result := 1;
end;

function NativePath(Value: String): String;
begin
  Result := Value;
  if Copy(Value, 1, 8) = '\\?\UNC\' then Result := '\\' + Copy(Value, 9, Length(Value))
  else if Copy(Value, 1, 4) = '\\?\' then Result := Copy(Value, 5, Length(Value));
end;

function NextButtonClick(PageID: Integer): Boolean;
var
  Target: String;
begin
  Result := True;
  if PageID = wpSelectDir then begin
    Target := AddBackslash(WizardDirValue);
    if not FileExists(Target + 'foobar2000.exe') or not FileExists(Target + 'portable_mode_enabled') then begin
      SuppressibleMsgBox('请选择已有的 foobar2000 x64 便携版目录。', mbError, MB_OK, IDOK);
      Result := False;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Target: String;
begin
  Target := AddBackslash(NativePath(WizardDirValue));
  Result := '';
  if not FileExists(Target + 'foobar2000.exe') or not FileExists(Target + 'portable_mode_enabled') then
    Result := '请选择安装了 foobar2000 x64 便携版的目录。';
end;

procedure CurStepChanged(Step: TSetupStep);
var
  Base, Args, LogPath: String;
  Code: Integer;
begin
  if Step <> ssPostInstall then Exit;
  Base := NativePath(ExpandConstant('{tmp}\smartshuffle'));
  Log('Target: ' + NativePath(ExpandConstant('{app}')));
  LogPath := NativePath(ExpandConstant('{localappdata}\foobar-smartshuffle-install.log'));
  Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
    Base + '\invoke-full-install.ps1" -Target "' + RemoveBackslashUnlessRoot(NativePath(ExpandConstant('{app}'))) +
    '" -LogPath "' + LogPath + '"';
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
     Args, Base, SW_HIDE, ewWaitUntilTerminated, Code) then
    RaiseException('无法启动安装程序。系统错误代码 ' + IntToStr(Code));
  InstallOK := Code = 0;
  if not InstallOK then
    RaiseException('安装失败。请检查目标目录写入权限以及 Columns UI、JSplitter 是否已安装。日志位于 ' + LogPath);
end;
