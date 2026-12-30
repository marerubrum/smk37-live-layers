# SPDX-License-Identifier: GPL-3.0-only
# SMK diagnostic snapshots and optional bounded note test. No preset or flash commands.
param([ValidateRange(1, 24)][int]$Count = 1, [ValidateRange(100, 5000)][int]$IntervalMs = 1000, [switch]$Trace, [ValidateRange(-1, 2)][int]$SplitProfile = -1,
      [ValidateRange(0, 127)][int[]]$Notes = @(), [ValidateRange(1, 16)][int]$Channel = 1, [ValidateRange(1, 100)][int]$Velocity = 65, [switch]$ReleaseOnly, [switch]$CpuDetails)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
public sealed class SmkReadOnlyMidi : IDisposable {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct InCaps { public ushort mid,pid; public uint version; [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string name; public uint support; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct OutCaps { public ushort mid,pid; public uint version; [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string name; public ushort tech,voices,notes,channels; public uint support; }
    [StructLayout(LayoutKind.Sequential)] struct Header { public IntPtr data; public uint length, recorded; public UIntPtr user; public uint flags; public IntPtr next; public UIntPtr reserved; public uint offset; [MarshalAs(UnmanagedType.ByValArray,SizeConst=8)] public UIntPtr[] reserved2; }
    delegate void InCallback(IntPtr handle, uint message, IntPtr instance, IntPtr param1, IntPtr param2);
    [DllImport("winmm.dll")] static extern uint midiInGetNumDevs();
    [DllImport("winmm.dll",CharSet=CharSet.Unicode)] static extern uint midiInGetDevCapsW(UIntPtr id,out InCaps caps,uint size);
    [DllImport("winmm.dll")] static extern uint midiOutGetNumDevs();
    [DllImport("winmm.dll",CharSet=CharSet.Unicode)] static extern uint midiOutGetDevCapsW(UIntPtr id,out OutCaps caps,uint size);
    [DllImport("winmm.dll")] static extern uint midiInOpen(out IntPtr h,uint id,InCallback cb,IntPtr instance,uint flags);
    [DllImport("winmm.dll")] static extern uint midiOutOpen(out IntPtr h,uint id,IntPtr cb,IntPtr instance,uint flags);
    [DllImport("winmm.dll")] static extern uint midiInPrepareHeader(IntPtr h,IntPtr header,uint size);
    [DllImport("winmm.dll")] static extern uint midiInAddBuffer(IntPtr h,IntPtr header,uint size);
    [DllImport("winmm.dll")] static extern uint midiInStart(IntPtr h);
    [DllImport("winmm.dll")] static extern uint midiInStop(IntPtr h);
    [DllImport("winmm.dll")] static extern uint midiInReset(IntPtr h);
    [DllImport("winmm.dll")] static extern uint midiInUnprepareHeader(IntPtr h,IntPtr header,uint size);
    [DllImport("winmm.dll")] static extern uint midiInClose(IntPtr h);
    [DllImport("winmm.dll")] static extern uint midiOutPrepareHeader(IntPtr h,IntPtr header,uint size);
    [DllImport("winmm.dll")] static extern uint midiOutLongMsg(IntPtr h,IntPtr header,uint size);
    [DllImport("winmm.dll")] static extern uint midiOutShortMsg(IntPtr h,uint message);
    [DllImport("winmm.dll")] static extern uint midiOutUnprepareHeader(IntPtr h,IntPtr header,uint size);
    [DllImport("winmm.dll")] static extern uint midiOutClose(IntPtr h);
    readonly int headerSize = Marshal.SizeOf(typeof(Header));
    readonly List<IntPtr> headers = new List<IntPtr>();
    readonly Queue<byte[]> messages = new Queue<byte[]>();
    readonly AutoResetEvent available = new AutoResetEvent(false);
    readonly InCallback callback;
    IntPtr input, output;
    static void Check(uint code,string operation) { if (code != 0) throw new InvalidOperationException(operation + " failed (Windows MIDI " + code + ")"); }
    static uint FindInput() { for (uint i=0;i<midiInGetNumDevs();i++) { InCaps c; if (midiInGetDevCapsW(new UIntPtr(i),out c,(uint)Marshal.SizeOf(typeof(InCaps)))==0 && c.name.StartsWith("SMK-37 Pro",StringComparison.OrdinalIgnoreCase)) return i; } throw new InvalidOperationException("SMK-37 Pro MIDI input not found"); }
    static uint FindOutput() { for (uint i=0;i<midiOutGetNumDevs();i++) { OutCaps c; if (midiOutGetDevCapsW(new UIntPtr(i),out c,(uint)Marshal.SizeOf(typeof(OutCaps)))==0 && c.name.StartsWith("SMK-37 Pro",StringComparison.OrdinalIgnoreCase)) return i; } throw new InvalidOperationException("SMK-37 Pro MIDI output not found"); }
    static IntPtr NewHeader(int size) { var h=new Header { data=Marshal.AllocHGlobal(size),length=(uint)size,reserved2=new UIntPtr[8] }; var p=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(Header))); Marshal.StructureToPtr(h,p,false); return p; }
    void Receive(IntPtr h,uint msg,IntPtr instance,IntPtr p1,IntPtr p2) { if (msg != 0x3c4 || p1 == IntPtr.Zero) return; var hdr=(Header)Marshal.PtrToStructure(p1,typeof(Header)); if (hdr.recorded == 0 || hdr.recorded > hdr.length) return; var b=new byte[hdr.recorded]; Marshal.Copy(hdr.data,b,0,b.Length); lock(messages) messages.Enqueue(b); available.Set(); }
    public SmkReadOnlyMidi() { callback=Receive; try { Check(midiInOpen(out input,FindInput(),callback,IntPtr.Zero,0x30000),"open MIDI input"); Check(midiOutOpen(out output,FindOutput(),IntPtr.Zero,IntPtr.Zero,0),"open MIDI output"); for(int i=0;i<64;i++) { var p=NewHeader(1024); headers.Add(p); Check(midiInPrepareHeader(input,p,(uint)headerSize),"prepare MIDI input"); Check(midiInAddBuffer(input,p,(uint)headerSize),"queue MIDI input"); } Check(midiInStart(input),"start MIDI input"); } catch { Dispose(); throw; } }
    public void Send(byte[] bytes) { IntPtr p=NewHeader(bytes.Length); try { var h=(Header)Marshal.PtrToStructure(p,typeof(Header)); Marshal.Copy(bytes,0,h.data,bytes.Length); Check(midiOutPrepareHeader(output,p,(uint)headerSize),"prepare SysEx"); Check(midiOutLongMsg(output,p,(uint)headerSize),"send SysEx"); var start=Environment.TickCount; while ((((Header)Marshal.PtrToStructure(p,typeof(Header))).flags & 1u)==0) { if(unchecked(Environment.TickCount-start)>3000) throw new TimeoutException("MIDI output did not finish"); Thread.Sleep(5); } Check(midiOutUnprepareHeader(output,p,(uint)headerSize),"release SysEx"); } finally { var h=(Header)Marshal.PtrToStructure(p,typeof(Header)); Marshal.FreeHGlobal(h.data); Marshal.FreeHGlobal(p); } }
    public byte[] Next(int timeoutMs) { var start=Environment.TickCount; for (;;) { lock(messages) { if(messages.Count>0) return messages.Dequeue(); } int remain=timeoutMs-unchecked(Environment.TickCount-start); if(remain<=0 || !available.WaitOne(remain)) return null; } }
    public void Note(int channel,int note,int velocity) { uint status=(uint)((velocity == 0 ? 0x80 : 0x90) | (channel - 1)); Check(midiOutShortMsg(output,status | ((uint)note << 8) | ((uint)velocity << 16)),"send note"); }
    public void Control(int channel,int cc,int value) { uint status=(uint)(0xB0 | (channel - 1)); Check(midiOutShortMsg(output,status | ((uint)cc << 8) | ((uint)value << 16)),"send control change"); }
    public void Bend(int channel,int value) { if(value<0 || value>16383) throw new ArgumentOutOfRangeException("value"); uint status=(uint)(0xE0 | (channel - 1)); Check(midiOutShortMsg(output,status | ((uint)(value & 127) << 8) | ((uint)(value >> 7) << 16)),"send pitch bend"); }
    public void Dispose() { if(input!=IntPtr.Zero) { midiInStop(input); midiInReset(input); foreach(var p in headers) { midiInUnprepareHeader(input,p,(uint)headerSize); var h=(Header)Marshal.PtrToStructure(p,typeof(Header)); Marshal.FreeHGlobal(h.data); Marshal.FreeHGlobal(p); } headers.Clear(); midiInClose(input); input=IntPtr.Zero; } if(output!=IntPtr.Zero) { midiOutClose(output); output=IntPtr.Zero; } }
}
'@
function Pack7([byte[]]$bytes) { $out=[Collections.Generic.List[byte]]::new(); $acc=0; $bits=0; foreach($byte in $bytes) { $acc=$acc -bor ([int]$byte -shl $bits); $bits+=8; while($bits -ge 7) { $out.Add([byte]($acc -band 127)); $acc=$acc -shr 7; $bits-=7 } }; if($bits) { $out.Add([byte]($acc -band 127)) }; return ,$out.ToArray() }
function Unpack7([byte[]]$bytes) { $out=[Collections.Generic.List[byte]]::new(); $acc=0; $bits=0; foreach($byte in $bytes) { $acc=$acc -bor ([int]$byte -shl $bits); $bits+=7; if($bits -ge 8) { $out.Add([byte]($acc -band 255)); $acc=$acc -shr 8; $bits-=8 } }; if($bits -and $acc) { throw 'Invalid SysEx padding' }; return ,$out.ToArray() }
function Read-Snapshot($session,[int]$tx) {
    $body=[byte[]]@(0,0x59,0x53,1,0,0,$tx,(( -bnot $tx) -band 255))
    $frame=[Collections.Generic.List[byte]]::new(); $frame.Add(0xf0); $frame.AddRange([byte[]](Pack7 $body)); $frame.Add(0xf7)
    if ($Trace) { [Console]::Error.WriteLine('TX ' + [BitConverter]::ToString($frame.ToArray())) }
    $session.Send($frame.ToArray())
    $deadline=[DateTime]::UtcNow.AddSeconds(3)
    while([DateTime]::UtcNow -lt $deadline) {
        $packet=$session.Next(300)
        if ($Trace -and $packet) { [Console]::Error.WriteLine('RX ' + [BitConverter]::ToString($packet)) }
        if (-not $packet -or $packet.Length -lt 4 -or $packet[0] -ne 0xf0 -or $packet[$packet.Length-1] -ne 0xf7) { continue }
        $data=Unpack7 $packet[1..($packet.Length-2)]
        if($data.Length -ne 38 -or $data[0] -ne 0 -or $data[1] -ne 0x59 -or $data[2] -ne 0x54 -or $data[3] -ne 31 -or $data[6] -ne $tx -or $data[7] -ne 1) { continue }
        $sum=0; for($i=6;$i -lt 37;$i++) { $sum+=$data[$i] }; if(((-bnot $sum) -band 255) -ne $data[37]) { throw 'Diagnostic checksum mismatch' }
        $b=$data[6..36]
        function U21($a,$i) { return ([int]$a[$i] -bor ([int]$a[$i+1] -shl 7) -bor ([int]$a[$i+2] -shl 14)) }
        return [ordered]@{ time=[DateTime]::UtcNow.ToString('o'); debug=[bool]$b[2]; voiceLimit=$b[3]; pedal=[bool]$b[4]; sustain=[bool]$b[5]; voices=@($b[7..9]); gated=@($b[10..12]); release=@($b[13..15]); renderUs=(U21 $b 16); peakUs=(U21 $b 19); budgetUs=(U21 $b 22); overruns=(U21 $b 25); keysHeld=@($b[28..30]) }
    }
    throw 'No diagnostic reply from the SMK; verify the firmware and USB connection.'
}
function Read-CpuSnapshot($session,[int]$tx) {
    $body=[byte[]]@(0,0x59,0x55,1,0,0,$tx,((-bnot $tx) -band 255))
    $frame=[Collections.Generic.List[byte]]::new(); $frame.Add(0xf0); $frame.AddRange([byte[]](Pack7 $body)); $frame.Add(0xf7)
    $session.Send($frame.ToArray()); $deadline=[DateTime]::UtcNow.AddSeconds(3)
    while([DateTime]::UtcNow -lt $deadline) {
        $packet=$session.Next(300)
        if (-not $packet -or $packet.Length -lt 4 -or $packet[0] -ne 0xf0 -or $packet[$packet.Length-1] -ne 0xf7) { continue }
        $data=Unpack7 $packet[1..($packet.Length-2)]
        if($data.Length -ne 37 -or $data[0] -ne 0 -or $data[1] -ne 0x59 -or $data[2] -ne 0x56 -or $data[3] -ne 30 -or $data[6] -ne $tx -or $data[7] -ne 1) { continue }
        $sum=0; for($i=6;$i -lt 36;$i++) { $sum+=$data[$i] }; if(((-bnot $sum) -band 255) -ne $data[36]) { throw 'CPU diagnostic checksum mismatch' }
        $b=$data[6..35]
        function U28($a,$i) { return ([uint32]$a[$i] -bor ([uint32]$a[$i+1] -shl 7) -bor ([uint32]$a[$i+2] -shl 14) -bor ([uint32]$a[$i+3] -shl 21)) }
        function U21Cpu($a,$i) { return ([uint32]$a[$i] -bor ([uint32]$a[$i+1] -shl 7) -bor ([uint32]$a[$i+2] -shl 14)) }
        return [ordered]@{ available=[bool]$b[2]; lostReason=$b[3]; barred=[bool]$b[4]; jobs=(U28 $b 5); fallbacks=(U28 $b 9); fmVoiceCalls=(U28 $b 13); analogVoiceCalls=(U28 $b 17); workerPeakUs=(U21Cpu $b 21); waitPeakUs=(U21Cpu $b 24); faults=(U21Cpu $b 27) }
    }
    throw 'No CPU diagnostic reply; this endpoint requires the newer firmware.'
}
function Set-CpuSplit($session,[int]$tx,[int]$profile) {
    $payload=[byte[]]@($tx,1,$profile)
    $sum=0; foreach($v in $payload) { $sum+=$v }
    $body=[byte[]]@(0,0x59,0x57,3,0,0) + $payload + [byte]((-bnot $sum) -band 255)
    $frame=[Collections.Generic.List[byte]]::new(); $frame.Add(0xf0); $frame.AddRange([byte[]](Pack7 $body)); $frame.Add(0xf7)
    $session.Send($frame.ToArray()); $deadline=[DateTime]::UtcNow.AddSeconds(3)
    while([DateTime]::UtcNow -lt $deadline) {
        $packet=$session.Next(300)
        if (-not $packet -or $packet.Length -lt 4 -or $packet[0] -ne 0xf0 -or $packet[$packet.Length-1] -ne 0xf7) { continue }
        $data=Unpack7 $packet[1..($packet.Length-2)]
        if($data.Length -ne 12 -or $data[0] -ne 0 -or $data[1] -ne 0x59 -or $data[2] -ne 0x58 -or $data[3] -ne 5 -or $data[6] -ne $tx -or $data[7] -ne 1) { continue }
        $sum=0; for($i=6;$i -lt 11;$i++) { $sum+=$data[$i] }; if(((-bnot $sum) -band 255) -ne $data[11]) { throw 'CPU split checksum mismatch' }
        if($data[8] -ne 0 -or $data[9] -ne $profile -or $data[10] -ne 1) { throw "CPU split refused: status $($data[8]), active profile $($data[9]), debug $($data[10])" }
        return
    }
    throw 'No CPU split reply; this control requires the newer firmware.'
}
$session=[SmkReadOnlyMidi]::new()
$held=[Collections.Generic.List[int]]::new()
try {
    if ($ReleaseOnly) { for($attempt=0;$attempt -lt 3;$attempt++) { foreach($note in $Notes) { $session.Note($Channel,$note,0) }; Start-Sleep -Milliseconds 120 }; $Notes=@() }
    $tx=1
    if ($SplitProfile -ge 0) { Set-CpuSplit $session $tx $SplitProfile; $tx++ }
    $baseline=Read-Snapshot $session $tx; if($CpuDetails) { $baseline['cpu']=Read-CpuSnapshot $session $tx }; $tx++; $baseline | ConvertTo-Json -Depth 4 -Compress
    if ($Notes.Count) {
        foreach($note in $Notes) {
            $session.Note($Channel,$note,$Velocity); $held.Add($note); Start-Sleep -Milliseconds 300
            $sample=Read-Snapshot $session $tx; if($CpuDetails) { $sample['cpu']=Read-CpuSnapshot $session $tx }; $tx++; $sample | ConvertTo-Json -Depth 4 -Compress
            if ($sample.overruns -gt $baseline.overruns -or $sample.renderUs -ge $sample.budgetUs) { [Console]::Error.WriteLine('Stopping note test: audio deadline exceeded.'); break }
        }
    } else {
        for($n=2;$n -le $Count;$n++) { Start-Sleep -Milliseconds $IntervalMs; $sample=Read-Snapshot $session $tx; if($CpuDetails) { $sample['cpu']=Read-CpuSnapshot $session $tx }; $sample | ConvertTo-Json -Depth 4 -Compress; $tx++ }
    }
} finally {
    for($attempt=0;$attempt -lt 3;$attempt++) { foreach($note in $held) { try { $session.Note($Channel,$note,0) } catch { [Console]::Error.WriteLine("Could not release note $note") } }; if($held.Count) { Start-Sleep -Milliseconds 120 } }
    if($SplitProfile -gt 0) { try { Set-CpuSplit $session 126 0 } catch { [Console]::Error.WriteLine("Could not restore CPU split: $_") } }
    $session.Dispose()
}
