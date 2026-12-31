# The same as start.s, for arm64: what it is for stands there.
        .section .text
        .globl  _start
        .type   _start, %function
_start: mov     x29, #0
        mov     x30, #0
        mov     x5, x0                          // what the dynamic linker wants to be called at the end
        ldr     x1, [sp]                        // argc
        add     x2, sp, #8                      // argv
        mov     x6, sp
        adrp    x0, :got:main
        ldr     x0, [x0, :got_lo12:main]
        adrp    x3, initialise
        add     x3, x3, :lo12:initialise
        mov     x4, #0
        bl      __libc_start_main
        bl      abort
        .size   _start, .-_start

# (argc, argv, environment)
        .type   initialise, %function
initialise:
        stp     x29, x30, [sp, #-64]!
        mov     x29, sp
        stp     x19, x20, [sp, #16]
        stp     x21, x22, [sp, #32]
        str     x23, [sp, #48]
        mov     w19, w0
        mov     x20, x1
        mov     x21, x2
        bl      _init
        adrp    x22, __init_array_start
        add     x22, x22, :lo12:__init_array_start
        adrp    x23, __init_array_end
        add     x23, x23, :lo12:__init_array_end
1:      cmp     x22, x23
        b.hs    2f
        ldr     x3, [x22], #8
        mov     w0, w19
        mov     x1, x20
        mov     x2, x21
        blr     x3
        b       1b
2:      ldr     x23, [sp, #48]
        ldp     x21, x22, [sp, #32]
        ldp     x19, x20, [sp, #16]
        ldp     x29, x30, [sp], #64
        ret
        .size   initialise, .-initialise
        .hidden __init_array_start
        .hidden __init_array_end

# fstat(descriptor, to), lstat(path, to)
        .globl  fstat
        .hidden fstat
        .type   fstat, %function
fstat:  mov     x8, #80
        b       ask
        .size   fstat, .-fstat
        .globl  lstat
        .hidden lstat
        .type   lstat, %function
lstat:  mov     x2, x1                          // newfstatat(AT_FDCWD, path, to, AT_SYMLINK_NOFOLLOW)
        mov     x1, x0
        mov     x0, #-100
        mov     x3, #0x100
        mov     x8, #79
ask:    svc     #0
        cmn     x0, #4095
        b.hs    3f
        ret
3:      stp     x29, x30, [sp, #-32]!
        mov     x29, sp
        str     x19, [sp, #16]
        neg     w19, w0
        bl      __errno_location
        str     w19, [x0]
        mov     w0, #-1
        ldr     x19, [sp, #16]
        ldp     x29, x30, [sp], #32
        ret
        .size   lstat, .-lstat

# atexit(function) and pthread_atfork(before, in the parent, in the child)
        .globl  atexit
        .hidden atexit
        .type   atexit, %function
atexit: mov     x1, #0
        adrp    x2, __dso_handle
        add     x2, x2, :lo12:__dso_handle
        b       __cxa_atexit
        .size   atexit, .-atexit
        .globl  pthread_atfork
        .hidden pthread_atfork
        .type   pthread_atfork, %function
pthread_atfork:
        adrp    x3, __dso_handle
        add     x3, x3, :lo12:__dso_handle
        b       __register_atfork
        .size   pthread_atfork, .-pthread_atfork
        .hidden __dso_handle

        .section .rodata
        .globl  _IO_stdin_used
        .type   _IO_stdin_used, %object
        .size   _IO_stdin_used, 4
_IO_stdin_used:
        .word   0x20001

        .section .note.GNU-stack, "", %progbits
