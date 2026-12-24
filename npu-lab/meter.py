"""Intel package energy from Windows PDH, cumulative counter in pWh on this system."""
import ctypes as ct
import time
class Raw(ct.Structure):
    _fields_=[('status',ct.c_uint32),('timestamp',ct.c_uint32*2),('value',ct.c_int64),
              ('second',ct.c_int64),('count',ct.c_uint32)]

class Meter:
    def __init__(self):
        self.pdh=ct.WinDLL('pdh')
        self.query=ct.c_void_p()
        self.counter=ct.c_void_p()
        self.check(self.pdh.PdhOpenQueryW(None,0,ct.byref(self.query)))
        self.check(self.pdh.PdhAddEnglishCounterW(self.query,
            r'\Energy Meter(RAPL_Package0_PKG)\Energy',0,ct.byref(self.counter)))
        self.read()

    @staticmethod
    def check(code):
        if code: raise OSError(code)

    def read(self):
        self.check(self.pdh.PdhCollectQueryData(self.query))
        raw=Raw()
        self.check(self.pdh.PdhGetRawCounterValue(self.counter,None,ct.byref(raw)))
        if raw.status>1: raise ValueError(raw.status)
        return (time.perf_counter(),raw.value)

    def since(self,previous):
        t,e=self.read()
        seconds=t-previous[0]
        joules=(e-previous[1])*3.6e-9
        if joules<=0: raise ValueError('counter reset')
        return dict(counter="pWh",seconds=seconds,packageJ=joules,packageW=joules/seconds)

if __name__=='__main__':
    m=Meter()
    a=m.read()
    time.sleep(2)
    print(a,m.since(a))
