ENTRY(_start)
PHDRS { text PT_LOAD FLAGS(5); ro PT_LOAD FLAGS(4); data PT_LOAD FLAGS(6); }
SECTIONS {
  . = 0x100000;
  .text : { *(.text._start) *(.text*) } :text
  . = ALIGN(0x1000);
  .rodata : { *(.rodata*) } :ro
  . = ALIGN(0x1000);
  .data : { *(.data*) *(.bss*) *(COMMON) . = ALIGN(0x1000); } :data
  /DISCARD/ : { *(.ARM.exidx*) *(.note*) *(.comment) }
}
