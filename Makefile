CC     ?= gcc
CFLAGS ?= -O2
CFLAGS += -std=c11 -Wall -Wextra -Wno-unused-parameter -D_GNU_SOURCE -D_FILE_OFFSET_BITS=64 -Isrc
LDFLAGS += -pthread

BIN   := bbb-hub
SRCS  := $(wildcard src/*.c)
OBJS  := $(SRCS:src/%.c=build/%.o)

.PHONY: all clean run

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

# Serves ./share on port 8080. Put files in ./share first.
run: all
	mkdir -p share
	./$(BIN) -r ./share -w ./web
