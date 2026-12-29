#CROSS_COMPILE ?= /home/tarun/BBB/linux-sdk/ti-processor-sdk-linux-am335x-evm-09.03.05.02/external-toolchain-dir/arm-gnu-toolchain-11.3.rel1-x86_64-arm-none-linux-gnueabihf/bin/arm-none-linux-gnueabihf-
CC := $(CROSS_COMPILE)gcc
AR := $(CROSS_COMPILE)ar
CFLAGS ?= -O2
CFLAGS += -std=c11 -Wall -Wextra -Wno-unused-parameter -D_GNU_SOURCE -D_FILE_OFFSET_BITS=64 -Isrc
LDFLAGS += -pthread

BIN   := bbb-hub
SRCS  := $(wildcard src/*.c)
OBJS  := $(SRCS:src/%.c=build/%.o)

.PHONY: all clean run install

all: $(BIN)

$(BIN): $(OBJS)
	$(CC) $(CFLAGS) -o $@ $(OBJS) $(LDFLAGS)

build/%.o: src/%.c | build
	$(CC) $(CFLAGS) -MMD -MP -c -o $@ $<

-include $(OBJS:.o=.d)

build:
	mkdir -p build

clean:
	rm -rf build $(BIN)

# Serves ./share on http://127.0.0.1:8080 with no login, for local testing only.
run: all
	mkdir -p share
	./$(BIN) -n -r ./share -w ./web

# Installs and starts the systemd service. Run "make" first, then this as root on the board.
install:
	sh deploy/install.sh
