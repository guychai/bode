# How bode starts, in place of the C library's Scrt1.o, and what Blood's own runtime wants of the C library, but only new ones have under these names. For x86-64.
# (See tools/glibc.sh.)

# Since glibc 2.34 it is the library that runs the initialisers of a program, before that the program does it: a program for both brings a function for them,
# which new libraries call too.
        .section .text
        .globl  _start
        .type   _start, @function
_start: endbr64
        xorl    %ebp, %ebp
        movq    %rdx, %r9                       # what the dynamic linker wants to be called at the end
        popq    %rsi                            # argc
        movq    %rsp, %rdx                      # argv
        andq    $-16, %rsp
        pushq   %rax
        pushq   %rsp
        xorl    %r8d, %r8d
        leaq    initialise(%rip), %rcx
        movq    main@GOTPCREL(%rip), %rdi
        call    *__libc_start_main@GOTPCREL(%rip)
        hlt
        .size   _start, .-_start

# (argc, argv, environment)
        .type   initialise, @function
initialise:
        endbr64
        pushq   %rbx
        pushq   %rbp
        pushq   %r12
        pushq   %r13
        subq    $8, %rsp
        movl    %edi, %ebp
        movq    %rsi, %r12
        movq    %rdx, %r13
        call    _init
        leaq    __init_array_start(%rip), %rbx
1:      leaq    __init_array_end(%rip), %rax
        cmpq    %rax, %rbx
        jae     2f
        movl    %ebp, %edi
        movq    %r12, %rsi
        movq    %r13, %rdx
        call    *(%rbx)
        addq    $8, %rbx
        jmp     1b
2:      addq    $8, %rsp
        popq    %r13
        popq    %r12
        popq    %rbp
        popq    %rbx
        ret
        .size   initialise, .-initialise
        .hidden __init_array_start
        .hidden __init_array_end

# fstat(descriptor, to), lstat(path, to): functions of the library since 2.33, before that a part of each program
        .globl  fstat
        .hidden fstat
        .type   fstat, @function
fstat:  endbr64
        movl    $5, %eax
        jmp     ask
        .size   fstat, .-fstat
        .globl  lstat
        .hidden lstat
        .type   lstat, @function
lstat:  endbr64
        movl    $6, %eax
        .size   lstat, .-lstat
ask:    syscall
        cmpq    $-4095, %rax
        jae     3f
        ret
3:      negl    %eax
        pushq   %rax
        call    *__errno_location@GOTPCREL(%rip)
        popq    %rcx
        movl    %ecx, (%rax)
        movl    $-1, %eax
        ret

# atexit(function) and pthread_atfork(before, in the parent, in the child), which are a part of each program in all versions
        .globl  atexit
        .hidden atexit
        .type   atexit, @function
atexit: endbr64
        xorl    %esi, %esi
        leaq    __dso_handle(%rip), %rdx
        jmp     *__cxa_atexit@GOTPCREL(%rip)
        .size   atexit, .-atexit
        .globl  pthread_atfork
        .hidden pthread_atfork
        .type   pthread_atfork, @function
pthread_atfork:
        endbr64
        leaq    __dso_handle(%rip), %rcx
        jmp     *__register_atfork@GOTPCREL(%rip)
        .size   pthread_atfork, .-pthread_atfork
        .hidden __dso_handle

# which glibc 2.28 looks for: a program that uses its present streams
        .section .rodata
        .globl  _IO_stdin_used
        .type   _IO_stdin_used, @object
        .size   _IO_stdin_used, 4
_IO_stdin_used:
        .long   0x20001

        .section .note.GNU-stack, "", @progbits
