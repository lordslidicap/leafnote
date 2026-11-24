BINARY  := leafnote
LDFLAGS := -s -w

.PHONY: all build run test clean linux windows darwin

all: build

build:
	go build -ldflags "$(LDFLAGS)" -o $(BINARY) .

run:
	go run .

# Vet + compile check (no external test framework needed).
test:
	go vet ./...
	go build ./...

linux:
	GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "$(LDFLAGS)" -o bin/leafnote-linux-amd64 .

windows:
	GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "$(LDFLAGS)" -o bin/leafnote-windows-amd64.exe .

darwin:
	GOOS=darwin GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "$(LDFLAGS)" -o bin/leafnote-darwin-amd64 .

clean:
	rm -rf bin $(BINARY)
