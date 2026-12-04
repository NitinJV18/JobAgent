' Silent launcher for Nitin's Cozy Agent Loft local Toby Bridge (runs in user desktop session with no black console window)
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "c:\Users\nitin\OneDrive\Desktop\JobAgent"
WshShell.Run "pythonw.exe scripts\loft_server.py --port 5173", 0, False
