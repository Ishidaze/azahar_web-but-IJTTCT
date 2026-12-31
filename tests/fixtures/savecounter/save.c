/* Minimal 3DS homebrew: keeps a boot counter in its save data, through the
 * Build: clang --target=armv6k-none-eabi -mfloat-abi=soft -O1 -nostdlib -ffreestanding
 *        -ffunction-sections -fuse-ld=lld -Wl,-T,link.ld -Wl,-z,max-page-size=0x1000 -Wl,-s save.c -o savecounter.elf
 * same FS service calls a retail game uses. Built for testing only. */
typedef unsigned int u32;
static u32 *cmdbuf(void){ u32 tls; __asm__ volatile("mrc p15,0,%0,c13,c0,3":"=r"(tls)); return (u32*)(tls+0x80); }
static int connect_port(u32 *h,const char *name){ register const char *r1 __asm__("r1")=name; register int r0 __asm__("r0"); register u32 o __asm__("r1");
  __asm__ volatile("svc 0x2D":"=r"(r0),"=r"(o):"r"(r1):"r2","r3","r12","memory"); *h=o; return r0; }
static int send(u32 h){ register u32 r0 __asm__("r0")=h; __asm__ volatile("svc 0x32":"+r"(r0)::"r1","r2","r3","r12","memory"); return r0; }
static void sleep_ms(u32 ms){ register u32 r0 __asm__("r0")=ms*1000000u; register u32 r1 __asm__("r1")=0; __asm__ volatile("svc 0x0A":"+r"(r0),"+r"(r1)::"r2","r3","r12","memory"); }
static char empty[1]={0};
void *memset(void *p,int v,unsigned n){ unsigned char *c=p; while(n--) *c++=v; return p; }

static u32 archive[2];
static int open_archive(u32 fs){ u32 *c=cmdbuf(); c[0]=0x080C00C2; c[1]=4; c[2]=1; c[3]=1; c[4]=(1<<14)|2; c[5]=(u32)empty;
  send(fs); archive[0]=c[2]; archive[1]=c[3]; return c[1]; }

void _start(void){
  u32 srv, fs, *c;
  connect_port(&srv,"srv:");
  c=cmdbuf(); c[0]=0x00010002; c[1]=0x20; c[2]=0; send(srv);
  c=cmdbuf(); c[0]=0x00050100; c[1]=0x553a7366; /* fs:U */ c[2]=0x00524553; /* SER */ c[3]=7; c[4]=0; send(srv); fs=c[3];
  c=cmdbuf(); c[0]=0x08010002; c[1]=0x20; c[2]=0; send(fs);
  if(open_archive(fs)){
    c=cmdbuf(); c[0]=0x084C0242; c[1]=4; c[2]=1; c[3]=1; c[4]=256; c[5]=4; c[6]=4; c[7]=5; c[8]=5; c[9]=0; c[10]=(1<<14)|2; c[11]=(u32)empty; send(fs);
    open_archive(fs);
  }
  static char path[]="/main"; u32 file, count=0;
  c=cmdbuf(); c[0]=0x080201C2; c[1]=0; c[2]=archive[0]; c[3]=archive[1]; c[4]=3; c[5]=sizeof path; c[6]=7; c[7]=0; c[8]=(sizeof path<<14)|2; c[9]=(u32)path;
  send(fs); file=c[3];
  c=cmdbuf(); c[0]=0x080200C2; c[1]=0; c[2]=0; c[3]=4; c[4]=(4<<4)|0xC; c[5]=(u32)&count; send(file);
  if(c[2]!=4) count=0;
  count++;
  c=cmdbuf(); c[0]=0x08030102; c[1]=0; c[2]=0; c[3]=4; c[4]=1; c[5]=(4<<4)|0xA; c[6]=(u32)&count; send(file);
  c=cmdbuf(); c[0]=0x08080000; send(file);
  for(;;) sleep_ms(100);
}
