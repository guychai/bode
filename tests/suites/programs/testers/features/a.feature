Feature: sums
  Scenario: two numbers
    Given the number 1
    When I add 2
    Then I have 3
  Scenario: wrong
    Given the number 1
    Then I have 3
