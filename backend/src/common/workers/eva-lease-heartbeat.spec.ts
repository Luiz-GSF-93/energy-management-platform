import {startEvaLeaseHeartbeat} from './eva-lease-heartbeat';
describe('active durable lease renewal',()=>{
 beforeEach(()=>jest.useFakeTimers());afterEach(()=>jest.useRealTimers());
 it('renews only while active',async()=>{const renew=jest.fn(async()=>{}),warn=jest.fn(),stop=startEvaLeaseHeartbeat(renew,warn,30,300);await jest.advanceTimersByTimeAsync(90);expect(renew).toHaveBeenCalledTimes(3);stop();await jest.advanceTimersByTimeAsync(100);expect(renew).toHaveBeenCalledTimes(3);expect(warn).not.toHaveBeenCalled();});
 it('never overlaps renewals',async()=>{let finish!:()=>void;const renew=jest.fn(()=>new Promise<void>(r=>{finish=r;})),stop=startEvaLeaseHeartbeat(renew,jest.fn(),30,300);await jest.advanceTimersByTimeAsync(100);expect(renew).toHaveBeenCalledTimes(1);finish();await Promise.resolve();stop();await jest.advanceTimersByTimeAsync(100);expect(renew).toHaveBeenCalledTimes(1);});
 it('bounds duration even when acknowledgement fails',async()=>{const renew=jest.fn(async()=>{throw Error('transport');}),warn=jest.fn();startEvaLeaseHeartbeat(renew,warn,30,90);await jest.advanceTimersByTimeAsync(300);expect(renew).toHaveBeenCalledTimes(2);expect(warn).toHaveBeenCalledTimes(2);});
});
